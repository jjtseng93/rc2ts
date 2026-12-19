import { usize, Option, bool, str, Vec, Range, InputChar, u16, char, slice, same, rustc_lexer } from "../../../src/parse-format";

export enum ParseMode { Format, InlineAsm, Diagnostic }
export type Piece = { data: str | Argument };
export const Piece = {
    Lit: (data: str) => ({ data }),
    NextArgument: (data: Argument) => ({ data }),
};

export type Argument = {
    position: Position,
    position_span: Range<usize>,
    format: FormatSpec,
}

export class FormatSpec {
    fill: Option<char> = null;
    fill_span: Option<Range<usize>> = null;
    align: Alignment = Alignment.AlignUnknown;
    sign: Option<Sign> = null;
    alternate: bool = false;
    zero_pad: bool = false;
    debug_hex: Option<DebugHex> = null;
    precision: Count = "CountImplied";
    precision_span: Option<Range<usize>> = null;
    width: Count = "CountImplied";
    width_span: Option<Range<usize>> = null;
    ty: str = "";
    ty_span: Option<Range<usize>> = null;
    static default() { return new FormatSpec(); }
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
                    self.last_open_brace = {start, end};
                    let arg = self.argument();
                    self.ws();
                    let close_brace_range = self.consume_pos('}')?.r;
                    if (!close_brace_range) throw SyntaxError("expected closing brace for format argument at " + idx);
                    if (self.is_source_literal) self.arg_places.push({start, end: close_brace_range.end});
                    return Piece.NextArgument(arg);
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

    consume(c: char): bool {
        let self = this;
        return self.consume_pos(c) !== null;
    }

    consume_pos(ch: char): Option<InputChar> {
        let self = this;
        let current = self.peek();
        if (current && ch === current.ch) {
            self.input_vec_index += 1;
            return current;
        }
        return null;
    }

    ws(): void {
        let self = this;
        for (let c; (c = self.peek()) && /\p{White_Space}/u.test(c.ch);) self.input_vec_index += 1;
    }

    argument(): Argument {
        let self = this;
        let start_idx = self.input_vec_index;
        let position = self.position();
        self.ws();
        let end_idx = self.input_vec_index;
        if (self.mode !== ParseMode.Format) throw SyntaxError("format mode");
        let format = self.format();
        if (position === null) {
            let i = self.curarg;
            self.curarg += 1;
            position = ["ArgumentImplicitlyIs", i];
        }
        let position_span = {start: self.input_vec_index2range(start_idx).start, end: self.input_vec_index2range(end_idx).start};
        return {position, position_span, format};
    }

    position(): Option<Position> {
        let self = this;
        let i = self.integer();
        if (i !== null) return ["ArgumentIs", i];
        let c = self.peek();
        if (c && rustc_lexer.is_id_start(c.ch)) {
            let word = self.word();
            return ["ArgumentNamed", word];
        }
        return null;
    }

    format(): FormatSpec {
        let self = this;
        let spec = FormatSpec.default();
        if (!self.consume(':')) return spec;
        let fill = self.peek(), align = self.peek_ahead()?.ch;
        if (fill && (align === '>' || align === '<' || align === '^')) {
            self.input_vec_index += 1;
            spec.fill = fill.ch;
            spec.fill_span = fill.r;
        }
        if (self.consume('<')) { spec.align = Alignment.AlignLeft; } else if (self.consume('>')) { spec.align = Alignment.AlignRight; } else if (self.consume('^')) { spec.align = Alignment.AlignCenter; }
        if (self.consume('+')) { spec.sign = (Sign.Plus); } else if (self.consume('-')) { spec.sign = (Sign.Minus); }
        if (self.consume('#')) { spec.alternate = true; }
        let havewidth = false;
        let range = self.consume_pos('0')?.r;
        if (range) {
            let r = self.consume_pos('$')?.r;
            if (r) {
                spec.width = ["CountIsParam", 0];
                spec.width_span = {start: range.start, end: r.end};
                havewidth = true;
            } else {
                spec.zero_pad = true;
            }
        }
        if (!havewidth) {
            let start_idx = self.input_vec_index;
            spec.width = self.count();
            if (spec.width !== "CountImplied") {
                let end = self.input_vec_index2range(self.input_vec_index).start;
                spec.width_span = {start: self.input_vec_index2range(start_idx).start, end};
            }
        }
        range = self.consume_pos('.')?.r;
        if (range) {
            if (self.consume('*')) {
                let i = self.curarg;
                self.curarg += 1;
                spec.precision = ["CountIsStar", i];
            } else {
                spec.precision = self.count();
            }
            spec.precision_span = {start: range.start, end: self.input_vec_index2range(self.input_vec_index).start};
        }
        let start_idx = self.input_vec_index;
        if (self.consume('x')) {
            if (self.consume('?')) {
                spec.debug_hex = DebugHex.Lower;
                spec.ty = "?";
            } else {
                spec.ty = "x";
            }
        } else if (self.consume('X')) {
            if (self.consume('?')) {
                spec.debug_hex = DebugHex.Upper;
                spec.ty = "?";
            } else {
                spec.ty = "X";
            }
        } else if (self.consume('?')) {
            spec.ty = "?";
        } else {
            spec.ty = self.word();
            if (spec.ty.length) {
                let start = self.input_vec_index2range(start_idx).start;
                let end = self.input_vec_index2range(self.input_vec_index).start;
                spec.ty_span = {start, end};
            }
        }
        return spec;
    }

    count(): Count {
        let self = this;
        let i = self.integer();
        if (i !== null) return self.consume('$') ? ["CountIsParam", i] : ["CountIs", i];
        let start_idx = self.input_vec_index;
        let word = self.word();
        if (!word.length) return "CountImplied";
        let r = self.consume_pos('$')?.r;
        if (r) return ["CountIsName", word, {start: self.input_vec_index2range(start_idx).start, end: r.start}];
        self.input_vec_index = start_idx;
        return "CountImplied";
    }

    word(): str {
        let self = this;
        let index = self.input_vec_index;
        let c = self.peek();
        if (!c || !rustc_lexer.is_id_start(c.ch)) return "";
        self.input_vec_index += 1;
        while ((c = self.peek()) && rustc_lexer.is_id_continue(c.ch)) self.input_vec_index += 1;
        let end = self.input_vec_index2pos(self.input_vec_index);
        let word = slice(self.input, self.input_vec_index2pos(index), end);
        if (word === "_") throw SyntaxError("invalid argument name `_`");
        return word;
    }

    integer(): Option<u16> {
        let self = this;
        let cur = 0;
        let found = false;
        let overflow = false;
        let start_index = self.input_vec_index;
        for (let c; (c = self.peek());) {
            let i = c.ch.charCodeAt(0) - 48;
            if (i < 0 || i > 9) break;
            self.input_vec_index += 1;
            let tmp = cur * 10 + i;
            if (tmp > 65535) overflow = true;
            cur = tmp & 65535;
            found = true;
        }
        if (overflow) throw SyntaxError("integer out of range for `u16` at " + self.input_vec_index2pos(start_index));
        return found ? cur : null;
    }

}
