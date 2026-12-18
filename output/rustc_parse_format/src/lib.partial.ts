import { usize, Option, bool, str, Vec, Range, InputChar, u16, char, slice, same } from "../../../src/parse-format";

export enum ParseMode { Format, InlineAsm, Diagnostic }
export type Piece = { data: str };
export const Piece = { Lit: (data: str): Piece => ({ data }) };

export type Argument = {
    position: Position,
    position_span: Range<usize>,
    format: FormatSpec,
}

export type FormatSpec = {
    fill: Option<char>,
    fill_span: Option<Range<usize>>,
    align: Alignment,
    sign: Option<Sign>,
    alternate: bool,
    zero_pad: bool,
    debug_hex: Option<DebugHex>,
    precision: Count,
    precision_span: Option<Range<usize>>,
    width: Count,
    width_span: Option<Range<usize>>,
    ty: str,
    ty_span: Option<Range<usize>>,
}

export type Position =
    ["ArgumentImplicitlyIs", usize]
    | ["ArgumentIs", usize]
    | ["ArgumentNamed", str];

export enum Alignment {
    AlignLeft,
    AlignRight,
    AlignCenter,
    AlignUnknown,
}


export enum Sign {
    Plus,
    Minus,
}


export enum DebugHex {
    Lower,
    Upper,
}


export type Count =
    ["CountIs", u16]
    | ["CountIsName", str, Range<usize>]
    | ["CountIsParam", usize]
    | ["CountIsStar", usize]
    | "CountImplied";

export type ParseError = {
    description: string,
    note: Option<string>,
    label: string,
    span: Range<usize>,
    secondary_label: Option<[string, Range<usize>]>,
    suggestion: Suggestion,
}

export type Suggestion =
    "None"
    | "UsePositional"
    | ["RemoveRawIdent", Range<usize>]
    | ["ReorderFormatParameter", Range<usize>, string]
    | ["AddMissingColon", Range<usize>]
    | "UseRustDebugPrintingMacro"
    | ["ReplacePythonConversion", Range<usize>, char];

export class Parser {
    private constructor() {}
    mode!: ParseMode;
    input!: str;
    input_vec!: Map<usize, InputChar>;
    input_vec_index!: usize;
    errors!: Vec<ParseError>;
    curarg!: usize;
    arg_places!: Vec<Range<usize>>;
    last_open_brace!: Option<Range<usize>>;
    is_source_literal!: bool;
    end_of_snippet!: usize;
    cur_line_start!: usize;
    line_spans!: Vec<Range<usize>>;

    next(): Option<Piece> {
        let self = this;
        let current = self.peek();
        if (current) {
            let { r: {start, end}, idx, ch } = current;
            switch (ch) {
                case '{':
                    self.input_vec_index += 1;
                    if (self.peek()?.ch === '{') {
                        let i = self.peek()!.idx;
                        self.input_vec_index += 1;
                        return Piece.Lit(self.string(i));
                    }
                    throw SyntaxError("argument");
                case '}':
                    self.input_vec_index += 1;
                    if (self.peek()?.ch === '}') {
                        let i = self.peek()!.idx;
                        self.input_vec_index += 1;
                        return Piece.Lit(self.string(i));
                    }
                    self.errors.push({
                        description: "unmatched `}` found",
                        note: "if you intended to print `}`, you can escape it using `}}`",
                        label: "unmatched `}`",
                        span: {start, end},
                        secondary_label: null,
                        suggestion: "None",
                    });
                    return null;
                default: return Piece.Lit(self.string(idx));
            }
        }
        if (self.is_source_literal) {
            let span = {start: self.cur_line_start, end: self.end_of_snippet};
            let last = self.line_spans.at(-1);
            if (!same(last, span)) self.line_spans.push(span);
        }
        return null;
    }

    static new(input: str, style: Option<usize>, snippet: Option<string>, appended_newline: bool, mode: ParseMode): Parser {
        if (snippet !== null) throw SyntaxError("snippet");
        let quote_offset = style === null ? 1 : style + 2;
        let is_source_literal = false, end_of_snippet = Buffer.byteLength(input) - (appended_newline ? 1 : 0);
        let input_vec = new Map<usize, InputChar>(), idx = 0;
        for (let ch of input) {
            let i = idx + quote_offset;
            let len = Buffer.byteLength(ch);
            input_vec.set(input_vec.size, new InputChar({start: i, end: i + len}, idx, ch));
            idx += len;
        }
        return Object.assign(new Parser(), {
            mode,
            input,
            input_vec,
            input_vec_index: 0,
            errors: [],
            curarg: 0,
            arg_places: [],
            last_open_brace: null,
            is_source_literal,
            end_of_snippet,
            cur_line_start: quote_offset,
            line_spans: [],
        });
    }

    peek(): Option<InputChar> {
        let self = this;
        return self.input_vec.get(self.input_vec_index) ?? null;
    }

    peek_ahead(): Option<InputChar> {
        let self = this;
        return self.input_vec.get(self.input_vec_index + 1) ?? null;
    }

    string(start: usize): str {
        let self = this;
        for (let p; (p = self.peek());) {
            let {r, idx: i, ch: c} = p;
            if (c === '{' || c === '}') return slice(self.input, start, i);
            if (c === '\n' && self.is_source_literal) {
                self.input_vec_index += 1;
                self.line_spans.push({start: self.cur_line_start, end: r.start});
                self.cur_line_start = r.end;
            } else {
                self.input_vec_index += 1;
                if (self.is_source_literal && r.start === self.cur_line_start && /\p{White_Space}/u.test(c)) self.cur_line_start = r.end;
            }
        }
        return slice(self.input, start);
    }

    input_vec_index2pos(index: usize): usize {
        let self = this;
        return self.input_vec.get(index)?.idx ?? Buffer.byteLength(self.input);
    }

    input_vec_index2range(index: usize): Range<usize> {
        let self = this;
        return self.input_vec.get(index)?.r ?? {start: self.end_of_snippet, end: self.end_of_snippet};
    }

}
