//! Every body table cell reports its box on the page under the path of its table, row and
//! index in the row: what the editor reads a table's column and row borders from.

mod support;

use cdoc_layout::{CellArea, Region};
use cdoc_model::{
    Block, CellProperties, Length, Table, TableCell, TableProperties, TableRow, TableWidth,
};

fn cell(text: &str, col_span: u32) -> TableCell {
    TableCell {
        properties: CellProperties {
            col_span,
            ..CellProperties::single()
        },
        header: false,
        blocks: vec![support::para(text)],
    }
}

fn row(cells: Vec<TableCell>) -> TableRow {
    TableRow {
        height: None,
        cant_split: false,
        cells,
    }
}

fn grid(rows: Vec<TableRow>) -> Block {
    Block::Table(Table {
        properties: TableProperties {
            style: None,
            width: TableWidth::Auto,
            alignment: None,
            borders: None,
            cell_padding: None,
        },
        column_widths: vec![Length(2000), Length(6000)],
        rows,
    })
}

fn path(c: &CellArea) -> Vec<u32> {
    assert_eq!(c.from.region, Region::Body { section: 0 });
    c.from.path.clone()
}

#[test]
fn cells_report_their_boxes_under_their_tables_path() {
    let doc = support::doc_with(vec![
        support::para("before"),
        grid(vec![
            row(vec![cell("wide", 2)]),
            row(vec![cell("a", 1), cell("b", 1)]),
        ]),
    ]);
    let page = &support::laid_out(&doc).pages[0];
    let paths: Vec<Vec<u32>> = page.cells.iter().map(path).collect();
    assert_eq!(paths, [vec![1, 0, 0], vec![1, 1, 0], vec![1, 1, 1]]);
    let [wide, a, b] = [0, 1, 2].map(|k| page.cells[k].rect);
    assert_eq!(
        (a.x, a.width, b.width),
        (wide.x, 2000, 6000),
        "the grid's widths"
    );
    assert_eq!(b.x, a.x + a.width, "b starts where a ends");
    assert_eq!(
        wide.width,
        a.width + b.width,
        "the span covers both columns"
    );
    assert_eq!(
        a.y,
        wide.y + wide.height,
        "the second row starts under the first"
    );
}

#[test]
fn a_cell_in_a_cell_is_reported_under_its_outer_cells_path() {
    let mut outer = cell("", 1);
    outer.blocks = vec![grid(vec![row(vec![cell("inner", 1)])])];
    let doc = support::doc_with(vec![grid(vec![row(vec![outer, cell("x", 1)])])]);
    let page = &support::laid_out(&doc).pages[0];
    let paths: Vec<Vec<u32>> = page.cells.iter().map(path).collect();
    assert!(paths.contains(&vec![0, 0, 0, 0, 0, 0]), "{paths:?}");
    assert!(paths.contains(&vec![0, 0, 1]), "{paths:?}");
}

#[test]
fn a_header_row_repeated_on_a_continuation_page_reports_no_cell() {
    let mut head = cell("Head", 2);
    head.header = true;
    let mut rows = vec![row(vec![head])];
    rows.extend((0..80).map(|i| row(vec![cell(&format!("r{i}"), 1), cell("x", 1)])));
    let layout = support::laid_out(&support::doc_with(vec![grid(rows)]));
    assert!(layout.pages.len() >= 2);
    let heads = |k: usize| {
        let cells = &layout.pages[k].cells;
        cells.iter().filter(|c| c.from.path == [0, 0, 0]).count()
    };
    assert_eq!(heads(0), 1, "the header row is reported where it is");
    assert_eq!(heads(1), 0, "its copy is not");
    assert!(!layout.pages[1].cells.is_empty(), "the rows on page 2 are");
}
