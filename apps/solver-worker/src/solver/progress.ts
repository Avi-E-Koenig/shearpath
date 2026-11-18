// Reads PackingSolver's log at verbosity 1. After the table header, each improvement prints a row
// "<seconds> <bins> <full waste %> <comment>"; "Final statistics" means it stopped on its own.

export type ProgressEvent = { readonly kind: 'improvement'; readonly atSeconds: number; readonly sheets: number } | { readonly kind: 'final' };

const ROW = /^\s*(\d+(?:\.\d+)?)\s+(\d+)\s+(\d+(?:\.\d+)?)(?:\s|$)/;

/** Turns log chunks into events; a chunk may end mid-line. */
export function progressReader() {
  let pending = '';
  let inTable = false;
  return (chunk: string): ProgressEvent[] => {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop()!;
    const events: ProgressEvent[] = [];
    for (const line of lines) {
      if (/^\s*Time\s+Bins\s/.test(line)) inTable = true;
      else if (/^Final statistics/.test(line)) {
        inTable = false;
        events.push({ kind: 'final' });
      } else if (inTable) {
        const row = ROW.exec(line);
        if (row) events.push({ kind: 'improvement', atSeconds: Number(row[1]), sheets: Number(row[2]) });
      }
    }
    return events;
  };
}
