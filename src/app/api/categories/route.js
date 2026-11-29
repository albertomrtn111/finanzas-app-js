import { NextResponse } from 'next/server';
import { requirePersonalUser } from '@/lib/session';
import { createLogged, logChange, newBatchId, renameCategory, updateLogged, webContext } from '@/lib/changeLog';
import { parseCategoryColor } from '@/lib/categoryColors';

const ENTITY = { income: 'income_category', expense: 'expense_category' };
import prisma from '@/lib/db';
import { badRequest } from '@/lib/apiResponses';

const validType = (type) => type === 'income' || type === 'expense';
const validName = (name) => typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 100;

// GET - Obtener categorías
export async function GET(request) {
    try {
        const auth = await requirePersonalUser();
        if (auth.response) return auth.response;
        const { userId } = auth;
        const { searchParams } = new URL(request.url);
        const type = searchParams.get('type') || 'expense';
        if (!validType(type)) return badRequest('Tipo de categoría inválido');

        let categories;
        if (type === 'income') {
            categories = await prisma.incomeCategory.findMany({
                where: { user_id: userId },
                orderBy: { name: 'asc' },
            });
        } else {
            categories = await prisma.expenseCategory.findMany({
                where: { user_id: userId },
                orderBy: { name: 'asc' },
            });
        }

        return NextResponse.json(categories);
    } catch (error) {
        console.error('Error obteniendo categorías:', error);
        return NextResponse.json({ error: 'Error del servidor' }, { status: 500 });
    }
}

// POST - Crear categoría
export async function POST(request) {
    try {
        const auth = await requirePersonalUser();
        if (auth.response) return auth.response;
        const { userId } = auth;
        const { name, type, color } = await request.json().catch(() => ({}));

        if (!validType(type) || !validName(name)) return badRequest('Categoría inválida');
        const parsedColor = parseCategoryColor(color);
        if (parsedColor.error) return badRequest(parsedColor.error);

        const category = await prisma.$transaction(tx => createLogged(tx, webContext(userId, 'categorias:crear'), ENTITY[type], {
            user_id: userId,
            name: name.trim(),
            color: parsedColor.value,
            created_at: new Date(),
        }));

        return NextResponse.json(category);
    } catch (error) {
        console.error('Error creando categoría:', error);
        if (error.code === 'P2002') {
            return NextResponse.json({ error: 'Esta categoría ya existe' }, { status: 400 });
        }
        return NextResponse.json({ error: 'Error al crear categoría' }, { status: 500 });
    }
}

// PUT - Editar una categoría: { type, oldName, newName?, color? }.
// newName la renombra (también en sus movimientos y presupuestos); color fija su color en los gráficos
// (null o '' vuelve al automático). Si cambian las dos cosas, quedan en un mismo lote para deshacerlas juntas.
export async function PUT(request) {
    try {
        const auth = await requirePersonalUser();
        if (auth.response) return auth.response;
        const { userId } = auth;
        const body = await request.json().catch(() => ({}));
        const { oldName, newName, type } = body || {};

        if (!validType(type) || !validName(oldName)) return badRequest('Categoría inválida');
        if (newName !== undefined && !validName(newName)) return badRequest('El nombre tiene que tener entre 1 y 100 caracteres');
        const changesColor = Object.prototype.hasOwnProperty.call(body, 'color');
        const parsedColor = changesColor ? parseCategoryColor(body.color) : { value: undefined };
        if (parsedColor.error) return badRequest(parsedColor.error);

        const previous = oldName.trim();
        const next = newName === undefined ? previous : newName.trim();
        const model = type === 'income' ? prisma.incomeCategory : prisma.expenseCategory;
        const existing = await model.findFirst({ where: { user_id: userId, name: previous } });
        if (!existing) return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });

        const renames = previous !== next;
        const recolors = changesColor && (existing.color ?? null) !== parsedColor.value;
        if (!renames && !recolors) return NextResponse.json({ message: 'Categoría actualizada', categoria: existing });

        const batchId = renames && recolors ? newBatchId() : null;
        const updated = await prisma.$transaction(async (tx) => {
            // Primero el color y después el nombre: al deshacer el lote se revierte en orden inverso.
            if (recolors) {
                const context = { ...webContext(userId, 'categorias:color'), batchId };
                await updateLogged(tx, context, ENTITY[type], { id: existing.id, user_id: userId }, { color: parsedColor.value });
            }
            if (renames) {
                // Igual que el MCP: queda como RENAME y deshacerlo vuelve a renombrar movimientos y presupuestos.
                const change = { ...webContext(userId, 'categorias:renombrar'), batchId };
                // La misma función que el MCP y el deshacer: movimientos, presupuestos y reglas de clasificación.
                await renameCategory(tx, userId, type, previous, next);
                await logChange(tx, change, { entity: ENTITY[type], entityId: existing.id, action: 'RENAME', before: { name: previous }, after: { name: next } });
            }
            return (type === 'income' ? tx.incomeCategory : tx.expenseCategory).findUnique({ where: { id: existing.id } });
        });

        return NextResponse.json({ message: 'Categoría actualizada', categoria: updated });
    } catch (error) {
        console.error('Error actualizando categoría:', error);
        if (error.code === 'P2002') return badRequest('Esta categoría ya existe');
        return NextResponse.json({ error: 'Error al actualizar' }, { status: 500 });
    }
}

// Borra la categoría por nombre y lo registra. Devuelve false si no existe.
function deleteCategoryLogged(userId, type, name) {
    const model = type === 'income' ? 'incomeCategory' : 'expenseCategory';
    return prisma.$transaction(async (tx) => {
        const existing = await tx[model].findFirst({ where: { user_id: userId, name } });
        if (!existing) return false;
        await tx[model].delete({ where: { id: existing.id } });
        await logChange(tx, webContext(userId, 'categorias:borrar'), { entity: ENTITY[type], entityId: existing.id, action: 'DELETE', before: existing });
        return true;
    });
}

// DELETE - Eliminar categoría
export async function DELETE(request) {
    try {
        const auth = await requirePersonalUser();
        if (auth.response) return auth.response;
        const { userId } = auth;
        const { searchParams } = new URL(request.url);
        const name = searchParams.get('name');
        const type = searchParams.get('type') || 'expense';
        if (!validType(type) || !validName(name)) return badRequest('Categoría inválida');

        // Verificar si está en uso
        if (type === 'income') {
            const inUse = await prisma.income.count({
                where: { user_id: userId, category: name },
            });
            if (inUse > 0) {
                return NextResponse.json(
                    { error: 'No se puede eliminar: la categoría está en uso' },
                    { status: 400 }
                );
            }
            if (!await deleteCategoryLogged(userId, 'income', name)) return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });
        } else {
            const inUseExp = await prisma.expense.count({
                where: { user_id: userId, category: name },
            });
            const inUseBud = await prisma.budget.count({
                where: { user_id: userId, category: name },
            });
            if (inUseExp > 0 || inUseBud > 0) {
                return NextResponse.json(
                    { error: 'No se puede eliminar: la categoría está en uso' },
                    { status: 400 }
                );
            }
            if (!await deleteCategoryLogged(userId, 'expense', name)) return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });
        }

        return NextResponse.json({ message: 'Categoría eliminada' });
    } catch (error) {
        console.error('Error eliminando categoría:', error);
        return NextResponse.json({ error: 'Error al eliminar' }, { status: 500 });
    }
}
