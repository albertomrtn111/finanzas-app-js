import styles from './ui.module.css';

// Punto con el color de una categoría. Es decorativo: el nombre siempre va al lado en texto.
export default function ColorDot({ color, size = 10, className = '' }) {
    return (
        <span
            aria-hidden="true"
            className={`${styles.colorDot} ${color ? '' : styles.colorDotAuto} ${className}`.trim()}
            style={{ width: size, height: size, ...(color ? { background: color } : {}) }}
        />
    );
}
