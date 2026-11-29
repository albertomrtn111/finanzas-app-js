'use client';

import { useId } from 'react';
import { CATEGORY_PALETTE, colorLabel } from '@/lib/categoryColors';
import styles from './categories.module.css';

// Elige el color de una categoría: «Automático», uno de la paleta o cualquier otro.
// value es '#rrggbb' o null (automático).
export default function CategoryColorPicker({ value, onChange, label = 'Color en los gráficos' }) {
    const id = useId();
    const custom = value && !CATEGORY_PALETTE.some(item => item.color === value);
    return (
        <fieldset className={styles.picker}>
            <legend className="form-label">{label}</legend>
            <div role="radiogroup" aria-label={label} className={styles.swatches}>
                <button
                    type="button"
                    role="radio"
                    aria-checked={!value}
                    className={`${styles.swatch} ${styles.auto} ${!value ? styles.selected : ''}`.trim()}
                    onClick={() => onChange(null)}
                    title="Automático"
                >
                    <span className={styles.srOnly}>Automático</span>
                </button>
                {CATEGORY_PALETTE.map(item => (
                    <button
                        key={item.color}
                        type="button"
                        role="radio"
                        aria-checked={value === item.color}
                        className={`${styles.swatch} ${value === item.color ? styles.selected : ''}`.trim()}
                        style={{ background: item.color }}
                        onClick={() => onChange(item.color)}
                        title={item.name}
                    >
                        <span className={styles.srOnly}>{item.name}</span>
                    </button>
                ))}
            </div>
            <div className={styles.customRow}>
                <label htmlFor={`${id}-otro`} className={styles.customLabel}>Otro color</label>
                <input
                    id={`${id}-otro`}
                    type="color"
                    className={`${styles.customInput} ${custom ? styles.selected : ''}`.trim()}
                    value={value || '#888888'}
                    onChange={event => onChange(event.target.value.toLowerCase())}
                />
                <span className={styles.current} aria-live="polite">Elegido: {colorLabel(value)}</span>
            </div>
        </fieldset>
    );
}
