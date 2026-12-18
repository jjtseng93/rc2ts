import { ast, WhereClause, FieldDef, token, PResult, Ident, Span, ThinVec, Parser as Base, exp, Option, Box, Ok, Some, None, err } from "../../../../src/parser";

export class Parser extends Base {
    public parse_generics(): PResult<ast.Generics> {
        if (this.eat_noexpect(token.PathSep)) err();
        let [params, span] = this.eat_lt() ? err() : [ThinVec.new(), Span.shrink_to_hi(this.prev_token.span)];
        return Ok<ast.Generics>({ params, where_clause: { has_where_token: false, predicates: ThinVec.new(), span: Span.shrink_to_hi(this.prev_token.span) }, span });
    }

    public parse_contract(): PResult<Option<Box<ast.FnContract>>> {
        let [declarations, requires] = this.parse_contract_requires();
        let ensures = this.parse_contract_ensures();
        return requires === None && ensures === None ? Ok(None) : Ok(Some(Box.new<ast.FnContract>({ declarations, requires, ensures })));
    }

    parse_contract_requires(): PResult<[ThinVec<ast.Stmt>,Option<Box<ast.Expr>>]> {
        return Ok(this.eat_keyword_noexpect(exp.ContractRequires.kw) ? err() : [ThinVec.new(), None]);
    }

    parse_contract_ensures(): PResult<Option<Box<ast.Expr>>> {
        return Ok(this.eat_keyword_noexpect(exp.ContractEnsures.kw) ? err() : None);
    }

    public parse_where_clause(): PResult<WhereClause> {
        return this.parse_where_clause_common(None)[0];
    }

    parse_where_clause_common(struct_:Option<[Ident,Span]>): PResult<[WhereClause,Option<ThinVec<FieldDef>>]> {
        if (!this.eat_keyword(exp.Where)) return Ok([{ has_where_token: false, predicates: ThinVec.new(), span: Span.shrink_to_hi(this.prev_token.span) }, None]);
        return err();
    }

}
