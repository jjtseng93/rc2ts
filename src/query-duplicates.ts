// A duplicate-key diagnostic can refer both to local and external IDs.
// Retain the two optional spans independently, and report the original
// crate only when the two crate numbers differ.
import {decl} from "./receiver-types";
import {shape} from "./record-repetitions";
import {stringToken} from "./record-code";
import type {RecordBinding} from "./record-index";
import {typeName} from "./record-fields";
import {MethodSyntax} from "./method-syntax";
import {parts,type Row} from "./item-syntax";
import {need} from "./traversal-model";

function message(b:RecordBinding){
  const d=decl(b),row=d.row.slice(d.start);
  need(d.attrs.length===2&&shape(d.attrs[0],"derive(Diagnostic)")&&d.attrs[1].length===4&&
    d.attrs[1][0]==="diag"&&d.attrs[1][1]==="("&&d.attrs[1][3]===")"&&
    shape(row.slice(0,3),"struct "+b.name+" {"),"diagnostic record");
  const [dup,local,foreign,...fields]=parts(row.slice(3,-1));
  need(dup&&local&&foreign&&shape(dup,"#[primary_span] pub duplicate_span:Option<Span>")&&
    shape([...local.slice(0,4),...local.slice(5)],"#[note()] pub orig_span:Option<Span>")&&
    shape([...foreign.slice(0,4),...foreign.slice(5)],"#[note()] pub different_crates:bool")&&
    fields.length===3&&fields.every((f,i)=>shape(f,"pub "+["crate_name","orig_crate_name","name"][i]+":Symbol")),"diagnostic shape");
  const diag=stringToken(d.attrs[1][2]),note=stringToken(local[4]),other=stringToken(foreign[4]);
  need(diag&&note&&other&&!/[{}]/.test(diag.replace("{$crate_name}","").replace("{$name}","")+note+
    other.replace("{$orig_crate_name}","")),"diagnostic placeholders");
  return `{ readonly diag: ${JSON.stringify(diag)}; readonly orig_span: ${JSON.stringify(note)}; readonly different_crates: ${JSON.stringify(other)} }`;
}

export function reportDuplicate(row:Row,diag:RecordBinding,g=""){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take()),p=shape(c.group("("),"@cx:TyCtxt<'_>,@key:Symbol,@old:DefId,@next:DefId,");
  need(p,"duplicate arguments");
  const {cx,key,old,next}=p;
  const lines=[`function ${fn}${g}(`,`    ${cx}: TyCtxt${g},`,`    ${key}: Symbol,`,`    ${old}: DefId,`,`    ${next}: DefId,`,") {"];
  c.need("{");
  const spans=new Map<string,string>(),vars=new Set(Object.values(p).map(typeName));
  need(vars.size===4,"shadowed parameters");
  while(c.accept("let")){
    const name=typeName(c.take());
    c.need("=",cx,".","hir_span_if_local","(");
    const id=c.take();
    need(!vars.has(name)&&(id===old||id===next)&&!spans.has(id),"diagnostic span");
    vars.add(name);spans.set(id,name);
    c.need(")",";");
    lines.push(`    let ${name} = ${cx}.hir_span_if_local(${id});`);
  }
  c.need(cx,".","dcx","(",")",".","emit_err","(",diag.name);
  const fields=parts(c.group("{"));
  c.need(")",";","}");c.done();
  need(spans.size===2&&fields.length===6,"diagnostic initialization");
  lines.push(`    ${cx}.dcx().emit_err({`,`        template: ${cx}.diagnostics.${diag.name},`);
  const expected=new Map([["duplicate_span",spans.get(next)!],["orig_span",spans.get(old)!],["name",key],
    ["crate_name",cx+".crate_name("+next+".krate)"],["orig_crate_name",cx+".crate_name("+old+".krate)"],
    ["different_crates","("+next+".krate != "+old+".krate)"]]);
  for(const field of fields){
    const label=field[0],expr=expected.get(label);
    need(expr&&expected.delete(label)&&shape(field,field.length===1&&label===expr?expr:label+":"+expr),"diagnostic field "+label);
    lines.push("        "+label+(field.length===1?"":": "+expr.replace(" != "," !== "))+",");
  }
  lines.push("    });","}");
  return {fn,lines,template:message(diag)};
}
