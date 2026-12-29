import {inside,read} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

export type Shapes=Map<string,Map<string,string>>;

export function reportFirst(d:Declaration,records:Shapes){
  const a:Capture={};
  requireShape(d.row,`impl<'tcx> @owner<'tcx> {
    pub fn @method(&self,@cx:TyCtxt<'tcx>,@span:Span,@ty:Ty<'tcx>){
      if let Some(@value)=self.@items.get(0){
        @cx.dcx().emit_err(DropCheckOverflow{span,ty,overflow_ty:*@value});
      }
    }
  }`,a);
  const {owner,method,cx,items,value}=a;
  const fields=records.get(owner);
  need(a.span==="span"&&a.ty==="ty"&&fields?.get(items)==="Vec<Ty<$tcx>>"&&
    new Set([cx,value,"span","ty","self"]).size===5,"first overflow diagnostic");
  [method,cx,items,value].forEach(typeName);
  return `    ${method}(${cx}: TyCtxt<$tcx>, span: Span, ty: Ty<$tcx>) {
        const ${value} = this.${items}[0]
        if (${value} !== undefined) {
            ${cx}.dcx().emit_err({span, ty, overflow_ty: ${value}} satisfies DropCheckOverflow<$tcx>)
        }
    }
}`;
}

// Lower the original FromIterator loop in source order. The inner loops
// append each element separately, so large vectors never become JS varargs.
export function collectFields(create:Declaration,fold:Declaration,records:Shapes){
  const a=read(create.row,`impl<'tcx> @owner<'tcx>{
    pub fn @empty()->@owner<'tcx>{@owner@@inputs}
  }`);
  const owner=typeName(a.owner[0]),empty=typeName(a.empty[0]),fields=records.get(owner);
  const init=parts(inside(a.inputs)).map(p=>typeName(read(p,"@field:vec![]").field[0]));
  need(fields&&fields.size===init.length&&new Set(init).size===init.length&&
    init.every(k=>fields.get(k)?.startsWith("Vec<")),"all empty vector fields");
  const b=read(fold.row,`impl<'tcx> FromIterator<@owner<'tcx>> for @owner<'tcx>{
    fn @method<@I:IntoIterator<Item=@owner<'tcx>>>(@arg:@I)->Self {
      let mut @result=Self::@empty();
      for @owner@@pattern in @arg @@body
      @result
    }
  }`,a);
  const arg=typeName(b.arg[0]),result=typeName(b.result[0]),method=typeName(b.method[0]);
  const pattern=parts(inside(b.pattern)).map(p=>typeName(read(p,"@name").name[0]));
  need(method==="from_iter"&&pattern.length===fields.size&&pattern.every(n=>fields.has(n))&&
    new Set([...pattern,arg,result,empty,method,"element"]).size===fields.size+5,"distinct vector bindings");
  const body=inside(b.body),out:string[]=[];
  let start=0;
  for(let i=0;i<body.length;i++){
    if(body[i]!==";")continue;
    const row=read(body.slice(start,i+1),result+".@dst.extend(@src);");
    const [from,to]=[row.src[0],row.dst[0]];
    need(fields.has(from)&&fields.get(to)===fields.get(from),"matching element types");
    out.push(`for (const element of ${from}) ${result}.${to}.push(element)`);
    start=i+1;
  }
  need(start===body.length&&out.length===fields.size,"complete vector extension");
  return `export namespace ${owner} {
    export function ${empty}<$tcx>(): ${owner}<$tcx> {
        return {${init.map(k=>k+": []").join(", ")}}
    }
    export function ${method}<$tcx>(${arg}: Iterable<${owner}<$tcx>>): ${owner}<$tcx> {
        let ${result} = ${empty}<$tcx>()
        for (const {${pattern.join(", ")}} of ${arg}) {
${indent(indent(indent(out.join("\n"))))}
        }
        return ${result}
    }
}`;
}
