-- Color de cada categoría para los gráficos (#rrggbb); sin color se usa la paleta automática.

-- AlterTable
ALTER TABLE "expense_categories" ADD COLUMN     "color" VARCHAR(7);

-- AlterTable
ALTER TABLE "income_categories" ADD COLUMN     "color" VARCHAR(7);
