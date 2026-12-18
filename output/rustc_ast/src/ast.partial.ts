import { Ident, Span, ThinVec, thin_vec, Box, Option, bool, NodeId, DUMMY_NODE_ID, LazyTokenStream, GenericArgs, Attribute,
    BlockCheckMode, StmtKind, ItemKind, Visibility, Const, CoroutineMarker, Safety, Extern, Ty, Pat, FnRetTy,
    Defaultness, Generics, FnContract, EiiImpl } from "../../../src/ast";
import { Delimiter } from "./token.partial";
import { DelimSpan, TokenStream } from "./tokenstream.partial";
const kw = { PathRoot: "{{root}}" };

export type AttrVec=ThinVec<Attribute>;

export class Path {
    constructor(public span: Span, public segments: ThinVec<PathSegment>) {}
    public static from_ident(ident: Ident): Path {
        let segments = thin_vec(PathSegment.from_ident(ident));
        return new Path(ident.span, segments);
    }
    public is_global(): bool {
        let self = this;
        return self.segments[0]?.ident.name === kw.PathRoot;
    }
    public is_single_argless_ident(): bool {
        let self = this;
        return self.segments.length === 1 && self.segments[0].args === null;
    }
    public as_single_argless_ident(): Option<Ident> {
        let self = this;
        return self.is_single_argless_ident() ? self.segments[0].ident : null;
    }
}

export class PathSegment {
    constructor(public ident: Ident, public id: NodeId, public args: Option<Box<GenericArgs>>) {}
    public static from_ident(ident: Ident): PathSegment {
        return new PathSegment(ident, DUMMY_NODE_ID, null);
    }
    public static path_root(span: Span): PathSegment {
        return PathSegment.from_ident(Ident.new(kw.PathRoot, span));
    }
}

export interface MacCallStmt {
    mac: Box<MacCall>,
    style: MacStmtStyle,
    attrs: AttrVec,
    tokens: Option<LazyTokenStream>,
}

export enum MacStmtStyle {
    Semicolon,
    Braces,
    NoBraces,
}

export class MacCall {
    constructor(public path: Path, public args: Box<DelimArgs>) {}
    public span(): Span {
        let self = this;
        if (!(self.args.dspan instanceof DelimSpan)) throw Error("span");
        return Span.to(self.path.span, self.args.dspan.entire());
    }
}

export class DelimArgs {
    constructor(public dspan: DelimSpan, public delim: Delimiter, public tokens: TokenStream) {}
    public need_semicolon(): bool {
        let self = this;
        return self.delim !== Delimiter.Brace;
    }
}

export interface Stmt {
    id: NodeId,
    kind: StmtKind,
    span: Span,
}

export interface Block {
    stmts: ThinVec<Stmt>,
    id: NodeId,
    rules: BlockCheckMode,
    span: Span,
}

export interface Param {
    attrs: AttrVec,
    ty: Box<Ty>,
    pat: Box<Pat>,
    id: NodeId,
    span: Span,
    is_placeholder: bool,
    has_const_keyword: bool,
}

export interface FnDecl {
    inputs: ThinVec<Param>,
    output: FnRetTy,
}

export interface FnHeader {
    constness: Const,
    coroutine_marker: Option<CoroutineMarker>,
    safety: Safety,
    ext: Extern,
}

export interface FnSig {
    header: FnHeader,
    decl: Box<FnDecl>,
    span: Span,
}

export interface Fn {
    defaultness: Defaultness,
    ident: Ident,
    generics: Generics,
    sig: FnSig,
    contract: Option<Box<FnContract>>,
    define_opaque: Option<ThinVec<[NodeId, Path]>>,
    body: Option<Box<Block>>,
    eii_impl: Option<Box<EiiImpl>>,
}

export interface Item<K=ItemKind> {
    attrs: AttrVec,
    id: NodeId,
    span: Span,
    vis: Visibility,
    kind: K,
    tokens: Option<LazyTokenStream>,
}

export interface ModSpans {
    inner_span: Span,
    inject_use_span: Span,
}

export interface Crate {
    id: NodeId,
    attrs: AttrVec,
    items: ThinVec<Box<Item>>,
    spans: ModSpans,
    is_placeholder: bool,
}
