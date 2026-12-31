// The derive builds one branch per payload. Capture suggestion formatting
// before moving plain arguments, and use a fresh argument map for each
// Subdiagnostic so that equal names in the parent and child remain distinct.
import {FluentResource,type InlineExpression,type Pattern} from "./host-fluent-syntax";
import type {DiagnosticSchema,Field,Payload,RecordLayout,Rule} from "./diagnostic-schema";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent} from "./record-code";
import {types} from "./receiver-types";
import {need} from "./traversal-model";

const q=JSON.stringify;
const numeric=new Set(["u32","u64","usize","i128","u128"]);
export function checkedCode(model:DiagnosticSchema,id:string){
  const er=model.scope.find([id]);
  need(/^E\d{4}$/.test(id)&&er?.owner.id==="rustc_errors::codes"&&er.kind==="const"&&er.name===id,"unknown error code");
  signature(er.owner,'pub const ${concat(E,$num)}:$crate::ErrCode=$crate::ErrCode::from_u32($num);');
  return Number(id.slice(1))+" as ErrCode";
}
function references(text:string,used:Set<string>){
  const resource=FluentResource.try_new("generated_msg = "+text+"\n").unwrap(),msg=resource.get_entry(0);
  need(resource.entries().count()===1&&msg?.value&&!msg.attributes.length,"invalid Fluent diagnostic");
  function inline(e:InlineExpression){
    if(e.tag==="VariableReference")used.add(e.id.name);
    else need(e.tag==="NumberLiteral"||e.tag==="StringLiteral","unsupported Fluent expression");
  }
  function pattern(p:Pattern){
    for(const e of p.elements)if(e.tag==="Placeable"){
      if(e.expression.tag==="Inline")inline(e.expression.inline);
      else{
        inline(e.expression.selector);
        for(const v of e.expression.variants)pattern(v.value);
      }
    }
  }
  pattern(msg.value);
}
function argument(f:Field,model:DiagnosticSchema){
  const value="self."+f.name;
  const projected=model.projected.get(f.inner);
  if(projected)return projected.argument(value);
  if(f.inner==="char")return "debug_char("+value+")";
  if(f.inner==="String"||f.inner==="bool"||/^&'\w+str$|^Cow<'\w+,str>$/.test(f.inner))return value;
  if(f.inner==="Edition")return "edition_string("+value+")";
  if(model.arguments.has(f.inner))return "fluent_value("+f.inner+"_full_string("+value+"))";
  if(f.inner==="Symbol")return value+".to_ident_string()";
  if(f.inner==="std::io::Error")return value+".toString()";
  if(f.inner==="Ident")return value+".to_string()";
  if(numeric.has(f.inner))return "IntoDiagArg.into_diag_arg("+value+")";
  if(f.inner==="DiagArgValue")return "fluent_value("+value+")";
  if(f.inner.startsWith("DiagSymbolList<&'")&&f.inner.endsWith("str>"))return "symbol_list("+value+")";
  if(f.inner.startsWith("Ty<'"))return value+".into_diag_arg(diag.deref_mut())";
  throw SyntaxError("unsupported diagnostic argument "+f.raw);
}
export function interpolate(code:string,lookup:(key:string)=>string){
  const expr:Row=[];
  let at=0;
  const text=(value:string)=>{
    need(!/[{}]/.test(value),"unsupported format literal");
    if(value)expr.push(q(value));
  };
  for(const m of code.matchAll(/\{\{|\}\}|\{([A-Za-z_]\w*)\}/g)){
    text(code.slice(at,m.index));
    if(!m[1])expr.push(q(m[0][0]));
    else expr.push(lookup(m[1]));
    at=m.index!+m[0].length;
  }
  text(code.slice(at));
  return expr.join(" + ")||'""';
}
function snippet(code:string,fields:Map<string,Field>){
  return interpolate(code,key=>{
    const f=fields.get(key);
    need(f&&!f.wrapper&&!f.attrs.length&&(["String","Symbol","Ident"].includes(f.raw)||
      /^&'\w+str$|^Cow<'\w+,str>$/.test(f.raw)),"unknown suggestion field "+key);
    return "self."+f.name+(f.raw==="Symbol"||f.raw==="Ident"?".to_string()":"");
  });
}
function replacement(a:Rule,fields:Map<string,Field>){
  return "["+[a.code!,...a.alternatives??[]].map(t=>snippet(t,fields)).join(", ")+"]";
}
function application(a:Rule){
  return q(a.applicability??"Unspecified")+", "+q(a.style??"ShowCode");
}
function spanCall(a:Rule,span:string,message:string){
  if(a.name==="help")return "diag.sub(Sublevel.Help, "+message+", MultiSpan.from_span("+span+"));";
  need(a.name==="label"||a.name==="note","unknown spanned operation "+a.name);
  return "diag.span_"+a.name+"("+span+", "+message+");";
}
function guarded(f:Field,emit:(value:string)=>string){
  const ref="self."+f.name;
  if(f.wrapper==="Vec")return "for (const item of "+ref+") {\n"+indent(emit("item"))+"\n}";
  if(f.wrapper==="Option")return "if ("+ref+" !== null) {\n"+indent(emit(ref))+"\n}";
  return emit(ref);
}
function payload(model:DiagnosticSchema,b:RecordLayout,p:Payload,manual:ReadonlySet<string>){
  const sub=b.derive==="Subdiagnostic",used=new Set<string>();
  const plain:Row=[],prep:Row=[],fields:Row=[],calls:Row=[],codes=new Map<Rule,string>();
  const heads=p.attrs.filter(a=>a.name==="diag"),parts=p.attrs.filter(a=>a.name==="multipart_suggestion");
  const nested=[...p.fields.values()].some(f=>f.attrs.some(a=>a.name==="subdiagnostic"));
  if(sub&&b.kind==="enum"&&!p.attrs.length&&!p.fields.size)return ["return;"];
  need(sub?(!!p.attrs.length||nested)&&!heads.length&&parts.length<=1:heads.length===1&&!parts.length,"diagnostic message count");
  const multiple=parts.length===1;
  for(const a of p.attrs){
    if(a.text!==undefined)references(a.text,used);
    if(a.name==="suggestion"){
      need(sub&&!multiple,"expected single subdiagnostic suggestion");
      const id="snippet"+codes.size;
      codes.set(a,id);
      prep.push("const "+id+" = "+replacement(a,p.fields)+";");
    }
  }
  let primary:string|undefined,applicability:string|undefined;
  for(const f of p.fields.values()){
    const primaryAttrs=f.attrs.filter(a=>a.name==="primary_span");
    if(primaryAttrs.length){
      need(!primary&&primaryAttrs.length===1&&f.inner==="Span"&&f.attrs[0]===primaryAttrs[0],
        "conflicting primary span");
      primary="self."+f.name;
    }
    for(const a of f.attrs){
      if(a.text!==undefined)references(a.text,used);
      if(a.name==="suggestion"||a.name==="suggestion_part"){
        need((a.name==="suggestion_part")===multiple&&f.inner==="Span"&&
          (multiple||!sub&&f.wrapper!=="Vec"),"invalid suggestion field");
        const id="snippet"+codes.size;
        codes.set(a,id);
        prep.push("const "+id+" = "+(multiple?snippet(a.code!,p.fields):replacement(a,p.fields))+";");
      }
    }
  }
  if(multiple)need(codes.size&&!primary,"incomplete multipart suggestion");
  if(sub)plain.push("const sub_args = new Map<string, string | number>();");
  for(const f of p.fields.values()){
    if(used.delete(f.name)){
      need(!f.attrs.length&&!f.wrapper,"non-argument field in diagnostic "+f.name);
      const value=argument(f,model);
      if(sub)plain.push("sub_args.set("+q(f.name)+", "+(f.inner==="bool"?"String("+value+")":value)+");");
      else if(numeric.has(f.inner)||f.inner==="DiagArgValue"||model.arguments.has(f.inner))plain.push("diag.deref_mut().args.set("+q(f.name)+", "+value+");");
      else plain.push("diag.arg("+q(f.name)+", "+value+");");
    }
    for(const a of f.attrs){
      if(a.name==="applicability"){
        need(sub&&!applicability&&f.raw==="Applicability"&&f.attrs.length===1&&
          p.attrs.some(a=>["suggestion","multipart_suggestion"].includes(a.name)&&!a.applicability),
          "invalid dynamic applicability");
        applicability="self."+f.name;
      }else if(a.name==="subdiagnostic"){
        const name=f.inner.split("<",1)[0],item=model.records.get(name);
        need(item?.derive==="Subdiagnostic"||manual.has(name),"missing nested diagnostic "+f.inner);
        const method=name+"_add_to_diag";
        fields.push(guarded(f,v=>method+"("+v+", diag);"));
      }else if(a.name==="primary_span"){
        if(sub)need(!f.wrapper,"wrapped primary span in subdiagnostic");
        else{
          // The checked span method replaces the whole MultiSpan. Resolve
          // Into<MultiSpan> from Span here, without an untyped shape test.
          if(f.wrapper==="Vec"){
            model.primaryList=true;
            fields.push("diag.deref_mut().span = primary_spans(self."+f.name+");");
          }else fields.push(guarded(f,v=>"diag.deref_mut().span = MultiSpan.from_span("+v+");"));
        }
      }else if(a.name==="suggestion_part"){
        fields.push(guarded(f,v=>"suggestions.push({span: "+v+", snippet: "+codes.get(a)+"});"));
      }else{
        need(!sub,"unsupported subdiagnostic field "+a.name);
        const msg="msg("+q(a.text)+")";
        if(f.inner==="bool"&&!f.wrapper&&(a.name==="note"||a.name==="help"))
          fields.push("if (self."+f.name+") diag."+a.name+"("+msg+");");
        else if(f.inner==="()"&&(a.name==="note"||a.name==="help"))
          fields.push(guarded(f,()=>"diag."+a.name+"("+msg+");"));
        else if(f.inner==="MultiSpan"&&a.name==="note")
          fields.push(guarded(f,v=>"diag.span_note("+v+", "+msg+");"));
        else{
          need(f.inner==="Span","expected span field for "+a.name);
          fields.push(guarded(f,v=>a.name==="context"?"diag.span_context("+v+");":
            a.name==="suggestion"?"diag.span_suggestions_with_style("+v+", "+msg+", "+codes.get(a)+", "+application(a)+");":
            spanCall(a,v,msg)));
        }
      }
    }
  }
  need(!used.size,"unknown diagnostic argument "+Array.from(used).join(", "));
  for(const a of p.attrs){
    if(a.name==="diag"){
      if(a.code){
        calls.push("diag.code("+checkedCode(model,a.code)+");");
      }
      continue;
    }
    need(a.text!==undefined,"missing diagnostic message");
    const msg="msg("+q(a.text)+")",message=sub?"format_diag_message("+msg+", sub_args)":msg;
    const form=applicability&&!a.applicability?applicability+", "+q(a.style??"ShowCode"):application(a);
    if(a.name==="multipart_suggestion"){
      calls.push("diag.multipart_suggestion_with_style("+message+", suggestions, "+form+");");
    }else if(a.name==="suggestion"){
      need(primary,"missing suggestion primary span");
      calls.push("diag.span_suggestions_with_style("+primary+", "+message+", "+codes.get(a)+", "+form+");");
    }else if(sub&&primary)calls.push(spanCall(a,primary,message));
    else{
      need(a.name==="note"||a.name==="help","unhandled diagnostic preamble");
      calls.push("diag."+a.name+"("+message+");");
    }
  }
  if(sub)return [...multiple?["const suggestions: {span: MultipartSpan; snippet: string}[] = [];"]:[],
    ...prep,...fields,...plain,...calls,"return;"];
  return ["const diag = Diag.new(dcx, level, msg("+q(heads[0].text)+"), at);",
    ...prep,...calls,...plain,...fields,"return diag;"];
}
function debugBody(b:RecordLayout){
  need(b.kind==="struct","expected struct Debug");
  const lines=["const builder = f.debug_struct("+q(b.name)+");"];
  for(const field of b.payloads[0].fields.values()){
    const name=field.name,value="self."+name;
    if(field.type==="DebugSpan")lines.push("{",
      "    const out = Debug.buffer();",
      "    const result = "+value+".fmt(out);",
      "    if (!result.ok) return result;",
      "    builder.field("+q(name)+", out.complete(result));","}");
    else{
      need(field.raw==="String"||field.raw==="bool"||field.raw==="&'staticstr","unsupported Debug member "+name);
      lines.push("builder.field("+q(name)+", "+value+");");
    }
  }
  lines.push("return builder.finish();");
  return "export function "+b.name+"_fmt(self: inputs."+b.type+", f: Formatter): Result {\n"+
    indent(lines.join("\n"))+"\n}";
}
function copyBodies(model:DiagnosticSchema,b:RecordLayout){
  const result:Row=[],arg="self: inputs."+b.type,ret=": inputs."+b.type;
  const lines:Row=[];
  if(b.tagged)lines.push("switch (self.tag) {");
  else need(b.kind==="struct","unverified Copy payload");
  for(const p of b.payloads){
    const fields:Row=[];
    if(b.tagged)fields.push("tag: "+b.name+"."+p.name);
    for(const field of p.fields.values()){
      need(field.raw==="Span"||field.raw==="MetaVarKind","non-Copy member "+b.name+"."+field.name);
      if(field.raw==="Span"){
        const binding=model.scope.find(["Span"]);
        need(binding?.owner.id==="rustc_span::span_encoding"&&binding.name==="Span"&&
          binding.owner.source().items.get("Span")?.attrs.some(a=>a.join("")==="derive(Clone,Copy,Eq,PartialEq,Hash)"),
          "unverified span Copy");
      }
      fields.push(field.name+": self."+field.name);
    }
    const tag=b.name+"."+p.name;
    if(b.tupleClass&&p.fields.size){
      lines.push("    case "+tag+": {","        "+tupleGuard(b,"self"),
        "        return new "+b.tupleClass+"("+tag+", self._0);","    }");
    }else lines.push((b.tagged?"    case "+tag+": ":"")+"return { "+fields.join(", ")+" };");
  }
  if(b.tagged)lines.push("}");
  result.push("export function "+b.name+"_clone("+arg+")"+ret+" {\n"+indent(lines.join("\n"))+"\n}");
  if(b.eq||b.debug&&b.kind==="enum"){
    need(b.eq&&b.debug&&b.tagged,"unverified enum derives");
    const eq=["if (self.tag !== other.tag) return false;","switch (self.tag) {"],debug=["switch (self.tag) {"];
    for(const p of b.payloads){
      const tag=b.name+"."+p.name,arm="    case "+tag+": ";
      if(!p.fields.size){
        eq.push(arm+"return true;");
        debug.push(arm+"return f.write_str("+q(p.name)+");");
      }else{
        need(p.fields.size===1&&p.fields.get("_0")?.raw==="MetaVarKind","unverified derived comparison");
        eq.push(arm+"{","        if (other.tag !== "+tag+") return false;",
          "        "+tupleGuard(b,"self"),"        "+tupleGuard(b,"other"),
          "        return self._0.eq(other._0);","    }");
        debug.push(arm+"{","        "+tupleGuard(b,"self"),"        const builder = f.debug_tuple("+q(p.name)+");",
          "        const out = Debug.buffer();","        const result = self._0.fmt(out);",
          "        if (!result.ok) return result;","        builder.field(out.complete(result));",
          "        return builder.finish();","    }");
      }
    }
    eq.push("}");debug.push("}");
    result.push("export function "+b.name+"_eq("+arg+", other: inputs."+b.type+"): boolean {\n"+indent(eq.join("\n"))+"\n}",
      "export function "+b.name+"_fmt("+arg+", f: Formatter): Result {\n"+indent(debug.join("\n"))+"\n}");
  }
  return result;
}
function tupleGuard(b:RecordLayout,id:string){
  need(b.tupleClass,"missing tuple class");
  return "if (!("+id+" instanceof "+b.tupleClass+")) throw TypeError("+q("invalid tuple of "+b.name)+");";
}
export function deriveBodies(model:DiagnosticSchema,manual:ReadonlySet<string>){
  const result:Row=[];
  for(const b of model.records.values())if(b.derive){
    const sub=b.derive==="Subdiagnostic",g=types([...b.params,"$diag"]);
    need(!b.params.includes("$diag"),"shadowed diagnostic lifetime");
    // A private record belongs to the source module. Pass only its
    // structural field contract to the expansion, without re-exporting it.
    const arg="self: "+(model.hidden.has(b.name)?"{ "+[...b.payloads[0].fields.values()].map(f=>{
      need(["Span","Symbol","string","str"].includes(f.type),"unsupported private field "+f.name);
      return f.name+": "+f.type;
    }).join("; ")+" }":"inputs."+b.type);
    const header=sub?"add_to_diag"+g+"("+arg+", diag: Diag<$diag>): void":
      "into_diag"+g+"("+arg+", dcx: DiagCtxtHandle<$diag>, level: Level, at: Loc): Diag<$diag>";
    const body:Row=[];
    if(b.kind==="struct")body.push(...payload(model,b,b.payloads[0],manual));
    else{
      body.push("switch (self.tag) {");
      for(const [index,p] of b.payloads.entries()){
        const steps=payload(model,b,p,manual);
        if(b.tupleClass&&p.fields.size)steps.unshift(tupleGuard(b,"self"));
        const tag=b.name+"."+p.name;
        // DiagnosticSchema emits these tags, in this same order, without
        // explicit discriminants. Verify that correspondence in generated TS.
        const test=model.staticTags?index+" satisfies inputs."+tag:tag;
        body.push("    case "+test+": {",indent(indent(steps.join("\n"))),"    }");
      }
      body.push("}",'throw TypeError("unhandled variant of '+b.name+'");');
    }
    result.push("export function "+b.name+"_"+header+" {\n"+indent(body.join("\n"))+"\n}");
  }
  for(const b of model.records.values()){
    if(b.copy)result.push(...copyBodies(model,b));
    if(b.debug&&b.kind==="struct")result.push(debugBody(b));
    if(b.debug&&b.kind==="enum")need(b.copy&&b.eq,"unsupported enum Debug");
  }
  return result.join("\n\n");
}
