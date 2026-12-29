// ControlFlow<()> and () share a continuation representation. Break(())
// needs a distinct inhabited residual so it can propagate through the walk.
import {basename} from "node:path";
import {parts} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {visitorContract} from "./type-visitation";
import {substitute} from "./visitor-walker";

export function flowVisitor(ctx:RecordIndex,owner:RecordScope){
  const {a,e,result,rust,tag}=visitorContract(owner);
  need(ctx.load(result)?.includes("export function VisitorResultForControlFlow<T"),"visited ControlFlow result");
  const ts=substitute(`import { ty, Const, Interner, PredicateProxy, Region, Self } from "./${basename(owner.file,".rs")}.flow";

export type TypeVisitable<I extends Interner>={
    visit_with<V extends TypeVisitor<I>>(visitor: V): V["Result"];
}
export type TypeSuperVisitable<I extends Interner>=TypeVisitable<I>&{
    super_visit_with<V extends TypeVisitor<I>>(visitor: V): V["Result"];
}
export class TypeVisitor<I extends Interner> {
    declare Result: Self.VisitorResult;
    visit_binder<T extends TypeVisitable<I>>(@t: ty.Binder<I,T>): Self.Result {
        return @t.super_visit_with(this)
    }
    visit_ty(@t: I["Ty"]): Self.Result {
        return @t.super_visit_with(this)
    }
    visit_region(@r: Region<I>): Self.Result {
        let @guar=ty.ReError(@r.kind());
        if (@guar) {
            return this.visit_error(@guar)
        } else {
            return Self.Result.output()
        }
    }
    visit_const(@c: Const<I>): Self.Result {
        return @c.super_visit_with(this)
    }
    visit_predicate<P extends PredicateProxy<I>>(@p: P): Self.Result {
        return @p.super_visit_with(this)
    }
    visit_clauses(@c: I["Clauses"]): Self.Result {
        return @c.super_visit_with(this)
    }
    visit_error(@err: I["ErrorGuaranteed"]): Self.Result {
        return Self.Result.output()
    }
}
`,a);
  const report=checkSimilarity(owner.id+"::TypeVisitor",rust,ts);
  const spec=ctx.provide(owner,"flowVisitor",ts);
  const inputs=ctx.provide(owner,"flow",`import { VisitorResultForControlFlow } from "${ctx.link(result)}"
import type { TypeSuperVisitable } from "./${basename(owner.file,".rs")}.flowVisitor"
export namespace Self {
    export type VisitorResult = void|true
    export type Result = VisitorResult
    export const Result = VisitorResultForControlFlow<true>()
}
type Kind = {tag:${tag};guar:object}|{tag:${parts(e.row.slice(e.row.indexOf("{")+1,-1),true).flatMap((_,i)=>i===tag?[]:[i]).join("|")}}
export namespace ty {
    export function ReError(k:Kind){return k.tag===${tag}?k.guar:null}
    export type Binder<I extends Interner,T> = TypeSuperVisitable<I>&{skip_binder():T}
}
export interface Interner {
    readonly Ty: TypeSuperVisitable<this>
    readonly Const: TypeSuperVisitable<this>
    readonly Clauses: TypeSuperVisitable<this>
    readonly Region: {kind():Kind}
    readonly ErrorGuaranteed: object
}
export type Region<I extends Interner> = I["Region"]
export type Const<I extends Interner> = I["Const"]
export type PredicateProxy<I extends Interner> = TypeSuperVisitable<I>
`);
  return {report,spec,inputs};
}
