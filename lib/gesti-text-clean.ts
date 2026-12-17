// Limpiezas de texto de Gesti que valen en cualquier lugar donde se muestra o
// se copia su respuesta: DNI sin puntos (se copia y pega más fácil) y sin
// marcas de negrita en lo que se pega afuera (borradores, celdas de tablas).

// "DNI", "D.N.I." o "Documento", seguido de hasta unos pocos caracteres que no
// son dígitos (": ", " N° ", "**: ") y el número con puntos de miles.
const LABELED_DNI = /(\b(?:D\.?\s?N\.?\s?I\b\.?|documento)[^\d\n$]{0,24}?)(\d{1,2})\.(\d{3})\.(\d{3})(?!\d|[.,]\d)/gi;

/** Saca los puntos de los DNI que aparecen con su etiqueta: "DNI: 93.468.728" → "DNI: 93468728". */
export function undotLabeledDni(text: string): string {
  return text.replace(LABELED_DNI, (_match, label: string, a: string, b: string, c: string) => `${label}${a}${b}${c}`);
}

const DOTTED_DNI = /^(\d{1,2})\.(\d{3})\.(\d{3})$/;

/** Un valor suelto que es un DNI con puntos ("93.468.728") queda sin puntos; cualquier otro, igual. */
export function undotDniValue(value: string): string {
  const match = DOTTED_DNI.exec(value.trim());
  return match ? `${match[1]}${match[2]}${match[3]}` : value;
}

/** Si una etiqueta (columna, campo) es la de un DNI. */
export function isDniLabel(label: string): boolean {
  return /\b(?:d\.?\s?n\.?\s?i\b|documento)/i.test(label.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
}

/** Sin marcas de negrita: `**texto**` → `texto`. */
export function stripBoldMarks(text: string): string {
  return text.replace(/\*\*/g, "");
}

/** Texto listo para pegar afuera (borradores): sin `**` y con los DNI sin puntos. */
export function cleanPasteText(text: string): string {
  return undotLabeledDni(stripBoldMarks(text));
}

type ChartCell = string | number | null;
type ChartLike = {
  title: string;
  subtitle?: string | undefined;
  labels?: string[] | undefined;
  series?: Array<{ name: string; values: number[] }> | undefined;
  columns?: string[] | undefined;
  rows?: ChartCell[][] | undefined;
  cards?:
    | Array<{
        title: string;
        subtitle?: string | undefined;
        badge?: string | undefined;
        fields?: Array<{ label: string; value: string | number }> | undefined;
      }>
    | undefined;
  items?: Array<{ label: string; value: string | number; hint?: string | undefined }> | undefined;
};

/** Un texto de una tabla o card: sin `**` y con los DNI etiquetados sin puntos; si queda vacío, el original. */
function cleanCellText(value: string): string {
  return cleanPasteText(value).trim() || value;
}

function cleanOptional(value: string | undefined): string | undefined {
  return value === undefined ? undefined : cleanCellText(value);
}

/**
 * Lo que Gesti manda a show_chart, limpio para mostrar: las celdas y campos no
 * dibujan markdown, así que un `**` quedaría literal. Las columnas y los campos
 * que son de DNI muestran el número sin puntos.
 */
export function cleanChartText<T extends ChartLike>(chart: T): T {
  const dniColumns = new Set((chart.columns ?? []).flatMap((column, index) => (isDniLabel(column) ? [index] : [])));
  return {
    ...chart,
    title: cleanCellText(chart.title),
    subtitle: cleanOptional(chart.subtitle),
    ...(chart.labels ? { labels: chart.labels.map(cleanCellText) } : {}),
    ...(chart.series ? { series: chart.series.map((serie) => ({ ...serie, name: cleanCellText(serie.name) })) } : {}),
    ...(chart.columns ? { columns: chart.columns.map(cleanCellText) } : {}),
    ...(chart.rows
      ? {
          rows: chart.rows.map((row) =>
            row.map((cell, index) =>
              typeof cell === "string"
                ? dniColumns.has(index)
                  ? undotDniValue(cleanCellText(cell))
                  : cleanCellText(cell)
                : cell
            )
          )
        }
      : {}),
    ...(chart.cards
      ? {
          cards: chart.cards.map((card) => ({
            ...card,
            title: cleanCellText(card.title),
            subtitle: cleanOptional(card.subtitle),
            badge: cleanOptional(card.badge),
            ...(card.fields
              ? {
                  fields: card.fields.map((field) => ({
                    label: cleanCellText(field.label),
                    value:
                      typeof field.value === "string"
                        ? isDniLabel(field.label)
                          ? undotDniValue(cleanCellText(field.value))
                          : cleanCellText(field.value)
                        : field.value
                  }))
                }
              : {})
          }))
        }
      : {}),
    ...(chart.items
      ? {
          items: chart.items.map((item) => ({
            ...item,
            label: cleanCellText(item.label),
            value: typeof item.value === "string" ? cleanCellText(item.value) : item.value,
            hint: cleanOptional(item.hint)
          }))
        }
      : {})
  };
}
