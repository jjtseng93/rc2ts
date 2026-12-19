import { AtomicU32, Ordering, assert } from "../../../../src/compat";
import { Span, Symbol, AttrId } from "../../../../src/ast";
import { AttrKind, AttrStyle, Attribute } from "../ast.partial";
import { CommentKind } from "../token.partial";

export class AttrIdGenerator {
    constructor(private _0: AtomicU32) {}
    static new(): AttrIdGenerator {
        return new AttrIdGenerator(AtomicU32.new(0));
    }
    mk_attr_id(): AttrId {
        let id = this._0.fetch_add(1, Ordering.Relaxed);
        assert(id !== 0xffff_ffff);
        return AttrId.from_u32(id);
    }
}

export function mk_doc_comment(
    g: AttrIdGenerator,
    comment_kind: CommentKind,
    style: AttrStyle,
    data: Symbol,
    span: Span,
): Attribute {
    return { kind: AttrKind.DocComment(comment_kind, data), id: g.mk_attr_id(), style, span };
}
