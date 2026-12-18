import { FxHashMap, Ident, Span, Symbol, Expr, LitKind, Option, Result, Vec, Box, usize, u16, char, bool, Variant, variant } from "../../../src/format-ast";

export interface FormatArgs {
    span: Span,
    template: Vec<FormatArgsPiece>,
    arguments: FormatArguments,
    uncooked_fmt_str: [LitKind, Symbol],
    is_source_literal: bool,
}

export const FormatArgsPiece = {
    Literal: variant<Symbol>()("Literal"),
    Placeholder: variant<FormatPlaceholder>()("Placeholder"),
};
export type FormatArgsPiece = Variant<typeof FormatArgsPiece>;

export class FormatArguments {
    private arguments: Vec<FormatArgument>;
    private num_unnamed_args: usize;
    private num_explicit_args: usize;
    private names: FxHashMap<Symbol, usize>;
    public static new(): FormatArguments { return new this(); }
    private constructor() {
        this.arguments = Vec.new();
        this.names = FxHashMap.default();
        this.num_unnamed_args = 0;
        this.num_explicit_args = 0;
    }
    public add(arg: FormatArgument): usize {
        let self = this;
        let index = self.arguments.length;
        let name = arg.kind.ident();
        if (name) self.names.set(name.name, index);
        else if (!self.names.size) self.num_unnamed_args += 1;
        if (arg.kind.tag !== "Captured") {
            if (self.num_explicit_args !== self.arguments.length) throw Error("captured arguments must be added last");
            self.num_explicit_args += 1;
        }
        self.arguments.push(arg);
        return index;
    }
    public by_name(name: Symbol): Option<[usize, FormatArgument]> {
        let self = this;
        let i = self.names.get(name);
        return i === undefined ? null : [i, self.arguments.at(i)!];
    }
    public by_index(i: usize): Option<FormatArgument> {
        let self = this;
        return i < self.num_explicit_args ? self.arguments[i] ?? null : null;
    }
    public unnamed_args(): readonly FormatArgument[] {
        let self = this;
        return self.arguments.slice(0, self.num_unnamed_args);
    }
    public named_args(): readonly FormatArgument[] {
        let self = this;
        return self.arguments.slice(self.num_unnamed_args, self.num_explicit_args);
    }
    public explicit_args(): readonly FormatArgument[] {
        let self = this;
        return self.arguments.slice(0, self.num_explicit_args);
    }
    public all_args(): readonly FormatArgument[] {
        let self = this;
        return self.arguments;
    }
    public all_args_mut(): Vec<FormatArgument> { return this.arguments; }
}

export interface FormatArgument {
    original_span: Span,
    kind: FormatArgumentKind,
    expr: Box<Expr>,
}

export class FormatArgumentKind {
    private constructor(readonly tag: string, private id: Option<Ident>) {}
    static get Normal() { return new this("Normal", null); }
    static Named(id: Ident) { return new this("Named", id); }
    static Captured(id: Ident) { return new this("Captured", id); }
    public ident(): Option<Ident> { return this.id; }
}

export interface FormatPlaceholder {
    argument: FormatArgPosition,
    span: Option<Span>,
    format_trait: FormatTrait,
    format_options: FormatOptions,
}

export interface FormatArgPosition {
    index: Result<usize, usize>,
    kind: FormatArgPositionKind,
    span: Option<Span>,
}

export enum FormatArgPositionKind {
    Implicit,
    Number,
    Named,
}

export enum FormatTrait {
    Display,
    Debug,
    LowerExp,
    UpperExp,
    Octal,
    Pointer,
    Binary,
    LowerHex,
    UpperHex,
}

export interface FormatOptions {
    width: Option<FormatCount>,
    precision: Option<FormatCount>,
    alignment: Option<FormatAlignment>,
    fill: Option<char>,
    sign: Option<FormatSign>,
    alternate: bool,
    zero_pad: bool,
    debug_hex: Option<FormatDebugHex>,
}

export enum FormatSign {
    Plus,
    Minus,
}

export enum FormatDebugHex {
    Lower,
    Upper,
}

export enum FormatAlignment {
    Left,
    Right,
    Center,
}

export const FormatCount = {
    Literal: variant<u16>()("Literal"),
    Argument: variant<FormatArgPosition>()("Argument"),
};
export type FormatCount = Variant<typeof FormatCount>;
