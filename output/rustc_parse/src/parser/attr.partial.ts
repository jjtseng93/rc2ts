import { ast, token, mk_doc_comment, PResult, AttrWrapper, Parser as Base, Some, None, Ok } from "../../../../src/attr";

export class Parser extends Base {
    parse_outer_attributes(): PResult<AttrWrapper> {
        let self = this;
        let outer_attrs: ast.AttrVec = [];
        let start_pos = self.num_bump_calls;
        for (;;) {
            let attr = token.DocComment(self.token.kind, (comment_kind, attr_style, data) => {
                if (attr_style !== ast.AttrStyle.Outer) {
                    let span = self.token.span;
                    let err = self.psess.dcx().struct_span_fatal(span, "expected outer doc comment");
                    err.code("E0753");
                    err.emit_fatal();
                }
                self.bump();
                return Some(mk_doc_comment(
                    self.psess.attr_id_generator,
                    comment_kind,
                    ast.AttrStyle.Outer,
                    data,
                    self.prev_token.span,
                ));
            });
            if (attr !== None) {
                if (attr.style === ast.AttrStyle.Outer) outer_attrs.push(attr);
            } else {
                break;
            }
        }
        return Ok({ attrs: outer_attrs, start_pos });
    }

    public parse_inner_attributes(): PResult<ast.AttrVec> {
        let self = this;
        let attrs: ast.AttrVec = [];
        for (;;) {
            let attr = token.DocComment(self.token.kind, (comment_kind, attr_style, data) => {
                if (attr_style === ast.AttrStyle.Inner) {
                    self.bump();
                    return Some(mk_doc_comment(
                        self.psess.attr_id_generator,
                        comment_kind,
                        attr_style,
                        data,
                        self.prev_token.span,
                    ));
                }
                return None;
            });
            if (attr !== None) {
                attrs.push(attr);
            } else {
                break;
            }
        }
        return Ok(attrs);
    }
}
