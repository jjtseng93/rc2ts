// Lower exhaustively matched borrowed AST variants into the same
// Target representation that static parser metadata uses.
import {bind,inside,print,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {api} from "./linked-schema";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordBinding} from "./record-index";
import {checkSimilarity} from "./similarity";
import {projectionUses} from "./record-projection";
import {need} from "./traversal-model";

const q=(v:string)=>JSON.stringify(v);

function variants(b:RecordBinding){
  const d=b.owner.source().items.get(b.name)!;
  return new Map(parts(d.row.slice(d.row.indexOf("{")+1,-1)).map(t=>[t[0],t.slice(1)]));
}
export function targetTags(ctx:RecordIndex,b:RecordBinding){
  const tags=[...variants(b).keys()].map(k=>k+": "+q(k));
  return ctx.provide(b.owner,b.name+".tags","export const "+b.name+" = { "+tags.join(", ")+" } as const;\n",b.owner.id+"::"+b.name);
}
function ast(ctx:RecordIndex,b:RecordBinding,row:Row,spec:string){
  const scope=b.owner;
  const a=read(row,"fn @method(@arg:&AstTarget<'_>)->Self { match @arg @@arms }");
  const fields=variants(binding(scope,"AstTarget","enum")),targets=variants(b);
  const tagSpec=targetTags(ctx,binding(scope,"AstTarget","enum"));
  const kinds=binding(scope,"GenericParamKind","enum"),expr=binding(scope,"Expr","struct").owner;
  signature(binding(scope,"Impl","struct").owner,"pub of_trait:Option<Box<TraitImplHeader>>,");
  signature(binding(scope,"GenericParam","struct").owner,"pub kind:GenericParamKind,");
  signature(expr,"pub kind:ExprKind,");
  signature(expr,"Paren(Box<Expr>),");
  const types:Row=[],lines:Row=[];
  // Keep recursive expressions separate from scalar fields for Native AOT.
  const data="data";
  for(const arm of parts(inside(a.arms))){
    const r=read(arm,"AstTarget::@id @@@rest");
    const id=r.id[0],f=fields.get(id);
    need(f&&fields.delete(id),"unexpected AST variant");
    let value:string,extra="";
    const unit=bind(r.rest,"=>Target::@out")??bind(r.rest,"(_)=>Target::@out")??bind(r.rest,"(..)=>Target::@out");
    const copy=bind(r.rest,"(_,@field)=>Target::@out(*@field)");
    if(unit){
      const out=unit.out[0];
      need(targets.get(out)?.length===0&&!!f.length===(r.rest[0]==="("),"expected unit target");
      if(f.length&&r.rest[1]==="_")need(parts(inside(f,"(")).length===1,"expected one field");
      value="Target."+out;
    }else if(copy){
      const out=copy.out[0],args=parts(inside(f,"("));
      need(args.length===2&&args[1].length===1&&targets.get(out)?.join("")==="("+args[1][0]+")","unexpected borrowed field");
      extra=args[1][0];
      value="Target."+out+"("+data+")";
    }else if(bind(r.rest,"{mac}=>Target::Delegation{mac:*mac}")){
      read(f,"{mac:bool,}");
      extra="boolean";value="Target.Delegation({ mac: data })";
    }else if(bind(r.rest,"(@i)=>Target::Impl{of_trait:@i.of_trait.is_some()}")){
      read(f,"(&'@a Impl)");
      extra="object | null";value="Target.Impl({ of_trait: data !== null })";
    }else if(bind(r.rest,"(@e)=>Target::from_expr(@e)")){
      read(f,"(&'@a Expr)");
      extra="Expr";value="from_expr(expr)";
    }else if(bind(r.rest,"(@t)=>*@t")){
      read(f,"(Target)");
      extra="Target";value=data;
    }else{
      const v=read(r.rest,"(@g)=>match @g.kind @@cases");
      read(f,"(&'@a GenericParam)");
      extra="GenericParamKind";
      lines.push("        case AstTarget."+id+": switch (data) {");
      const params=variants(kinds);
      for(const item of parts(inside(v.cases))){
        const c=bind(item,"GenericParamKind::@tag=>Target::@out")??read(item,"GenericParamKind::@tag{..}=>Target::@out");
        need(params.delete(c.tag[0])&&targets.get(c.out[0])?.length===0,"parameter variant");
        lines.push(print(c,"            case GenericParamKind.@tag: return Target.@out;"));
      }
      need(!params.size,"missing parameter variant");
      lines.push("        }");
      value="";
    }
    if(value)lines.push("        case AstTarget."+id+": return "+value+";");
    const payload=extra==="Expr"?"readonly expr: Expr; readonly data?: never":
      "readonly expr?: never; readonly data"+(extra?": "+extra:"?: never");
    types.push("    | { readonly tag: "+q(id)+"; "+payload+" }");
  }
  need(!fields.size,"missing AST arm");
  const header=print(a,"export function @method(@arg: AstTarget): Target {\n    const { tag, data, expr } = @arg;\n    switch (tag) {");
  const inputs=[
    'import type { AssocCtxt, MethodKind, Target } from '+q(spec)+';',
    'import { AstTarget } from '+q(tagSpec)+';',
    'export { AstTarget };',
    variantTags(kinds.owner,kinds.name),variantTags(expr,"ExprKind"),
    'export type Expr = { readonly kind: ExprKind.Paren; readonly inner: Expr } | { readonly kind: Exclude<ExprKind, ExprKind.Paren> };',
    'export type AstTarget =',types.join("\n")+";",""
  ].join("\n");
  return {inputs,method:[header,...lines,"    }","}"].join("\n")};
}
function expression(row:Row){
  const a=read(row,"fn @method(@arg:&ast::Expr)->Self{match &@arg.kind @@arms}");
  const body=parts(inside(a.arms)).map(arm=>{
    const {lhs,rhs}=read(arm,"@@@lhs=>@@@rhs");
    const pat=parts(lhs,"|").map(p=>{
      if(p.join("")==="_")return "default:";
      const name=bind(p,"ast::ExprKind::@id(..)")??bind(p,"ast::ExprKind::@id{..}")??read(p,"ast::ExprKind::@id(@inner)",a);
      if(name.inner){
        need(name.id[0]==="Paren","expression recursion");
        read(rhs,"Self::@method(&@inner)",name);
      }
      return print(name,"case ExprKind.@id:");
    }).join(" ");
    return "        "+pat+" return "+(bind(rhs,"Self::@method(&@inner)",a)?print(a,"@method(@arg.inner)"):print(read(rhs,"Self::@out"),"Target.@out"))+";";
  });
  return [print(a,"export function @method(@arg: Expr): Target {\n    switch (@arg.kind) {"),...body,"    }","}"].join("\n");
}
function labels(b:RecordBinding,row:Row){
  const a=read(row,"fn @method(self)->&'static str{match self @@arms}"),decl=variants(b);
  const cases:Row=[],seen=new Set<string>();
  for(const arm of parts(inside(a.arms))){
    const r=read(arm,"Target::@id @@@rest"),id=r.id[0],v=decl.get(id);
    need(v,"unknown display label target");
    const [pat,rhs]=parts(r.rest,"=>"),text=stringToken(rhs[0]);
    need(rhs.length===1&&text!==undefined,"expected label constant");
    let code="Target."+id;
    if(!v.length)need(!pat.length,"expected unit pattern");
    else if(bind(pat,"(_)")){
      read(v,"(AssocCtxt)");
      cases.push("    ...assoc("+code+", "+q(text)+"),");
      seen.add(id);
      continue;
    }else if(bind(pat,"{..}")){
      const field=read(v,"{@field:bool}").field[0];
      for(const flag of [false,true])cases.push("    ["+code+"({ "+field+": "+flag+" }), "+q(text)+"],");
      seen.add(id);
      continue;
    }
    else if(bind(pat,"{of_trait:true}")||bind(pat,"{of_trait:false}"))code+="({ of_trait: "+pat[3]+" })";
    else if(bind(pat,"(MethodKind::Trait{body:true})")||bind(pat,"(MethodKind::Trait{body:false})"))
      code+="({ Trait: { body: "+pat[7]+" } })";
    else code+="("+q(read(pat,"(MethodKind::@kind)").kind[0])+")";
    cases.push("    ["+code+", "+q(text)+"],");
    seen.add(id);
  }
  need(seen.size===decl.size,"missing labels");
  return [print(a,"export const @method = labels(["),...cases,"]);"].join("\n");
}
// Expand wildcard patterns over a verified finite domain. Deep equality
// compares associated context payloads by value rather than identity.
const helper=[
  'function assoc(f: typeof Target.AssocConst | typeof Target.AssocTy, s: string): [Target, string][] {',
  '    return [[f("Trait"), s], [f({ Impl: { of_trait: true } }), s], [f({ Impl: { of_trait: false } }), s]];',
  '}',
  'function labels(cases: [Target, string][]) {',
  '    return (self: Target): string => {',
  '        for (const [pattern, text] of cases) {',
  '            if (Bun.deepEquals(pattern, self, true)) return text;',
  '        }',
  '        throw Error("unreachable");',
  '    };',
  '}'
].join("\n");

export function targetMethods(ctx:RecordIndex,b:RecordBinding,spec:string){
  const scope=b.owner;
  signature(binding(scope,"AssocCtxt","enum").owner,"pub enum AssocCtxt{Trait,Impl{of_trait:bool},}");
  signature(scope,"pub enum MethodKind{Trait{body:bool,},TraitImpl,Inherent,}");
  const rows=["from_ast_target","from_expr","name","plural_name"].map(key=>api(b,key));
  const {inputs,method}=ast(ctx,b,rows[0],spec);
  const types=ctx.provide(scope,"classify_input",inputs);
  const uses=projectionUses(scope,new Map(["Expr","GenericParamKind","ast"].map(id=>[id,{id,value:false}])));
  const source=uses.lines.join(" ")+"impl Target{"+rows.map(r=>"pub "+r.join(" ")).join(" ")+"}";
  const ts=['import { AstTarget, Expr, ExprKind, GenericParamKind } from '+q(types)+';',
    'import { Target } from '+q(spec)+';',"",method,"",expression(rows[1]),"",labels(b,rows[2]),"",labels(b,rows[3]),"",helper,""].join("\n");
  checkSimilarity(scope.id+"::classify",source,ts);
  return {types,methods:ctx.provide(scope,"classify",ts)};
}
