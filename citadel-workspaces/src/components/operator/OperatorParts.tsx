/** The dashboard's building blocks: a stat tile, a titled section and a counts table. */
import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function StatTile({ label, value, note }: { label: string; value: string; note?: string }): JSX.Element {
  return (
    <Card className="p-3 sm:p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note !== undefined && <p className="text-xs text-muted-foreground">{note}</p>}
    </Card>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <Card>
      <CardHeader className="p-4 pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0">{children}</CardContent>
    </Card>
  );
}

export interface Column { readonly label: string; readonly numeric?: boolean }

/** Rows of text cells; scrolls sideways inside its card on a narrow screen rather than the page. */
export function CountsTable({ columns, rows, empty }: { columns: readonly Column[]; rows: readonly (readonly string[])[]; empty: string }): JSX.Element {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <Table>
        <TableHeader>
          <TableRow>{columns.map((c: Column): JSX.Element => <TableHead key={c.label} className={c.numeric === true ? 'text-right' : ''}>{c.label}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row: readonly string[]): JSX.Element => (
            <TableRow key={row[0]}>
              {row.map((cell: string, i: number): JSX.Element => (
                <TableCell key={columns[i].label} className={`whitespace-nowrap ${columns[i].numeric === true ? 'text-right tabular-nums' : ''}`}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
