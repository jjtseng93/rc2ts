import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {groupEnd} from "./rust";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

// Capture record arguments in evaluation order. Lower them positionally so
// the AOT compiler sees a concrete Span even when several diagnostic types
// meet at the same emitter. The names remain on the resulting fields.
export function diagnosticArguments(tokens:Row,module:string){
  const row=tokens.filter(t=>!t.startsWith("//")),names=new Map<string,Row>();
  for(let i=0;i<row.length;i++){
    if(row[i]!==module||row[i+1]!=="::"||row[i+3]!=="{")continue;
    const name=typeName(row[i+2]),end=groupEnd(row,i+3);
    const keys=parts(row.slice(i+4,end-1)).map(part=>{
      need(part.length===1||part[1]===":","record argument");
      return typeName(part[0]);
    });
    need(new Set(keys).size===keys.length&&(!names.has(name)||names.get(name)!.join()===keys.join()),"consistent diagnostic fields");
    names.set(name,keys);
  }
  return names;
}

// Construct the fields and message metadata for a borrowed emit_err. Keep
// nested diagnostics as records: consumers can attach a note after creation.
export function diagnosticValues(scope:RecordScope,module:string,names:Map<string,Row>){
  const binding=scope.find([module||names.keys().next().value!]);
  const owner=!module&&binding?.kind==="struct"?binding.owner:binding?.kind==="mod"?binding.owner.child(binding.name):undefined;
  need(owner&&owner.local,"diagnostic owner");
  for(const derive of ["Diagnostic","Subdiagnostic"]){
    need(owner.source().uses.some(row=>{
      const uses:Directives={uses:[],modules:[]};
      return readDirective(row,0,uses)===row.length&&uses.uses.some(u=>u.local===derive&&u.path.join("::")==="rustc_macros::"+derive);
    }),"resolved diagnostic derive");
  }
  const top:Row=[],nested=new Set<string>(),entries:Row=[];
  const slots=[...new Set([...names.values()].flat())];
  const q=JSON.stringify;
  for(const [name,args] of names){
    definition(scope,(module?module+"::":"")+typeName(name),"struct",owner.id);
    const d=owner.source().items.get(name);
    need(d&&(d.vis==="crate"||!module&&d.vis==="super")&&scope.accessible(owner,d.vis),"visible diagnostic");
    const {derive}=read(d.attrs[0],"derive(@derive)"),kind=derive[0];
    need(kind==="Diagnostic"||kind==="Subdiagnostic","diagnostic record");
    const isTop=kind==="Diagnostic";
    if(isTop)top.push(name);else nested.add(name);
    const open=d.row.indexOf("{",d.start),params=d.row.slice(d.start+2,open).join("");
    need(params===""||params==="<'a>","record lifetime");
    const fields=new Map<string,string>(),labels:Row=[],helps:Row=[],notes:Row=[];
    let primary="",message="",code="";
    function meta(attr:Row,key=""){
      if(attr[0]==="primary_span"){
        need(!primary&&fields.get(key)==="Span"&&attr.length===1,"single primary span");
        primary=key;return;
      }
      if(attr[0]==="subdiagnostic"){
        need(attr.length===1&&fields.get(key)?.startsWith("ReturnType"),"optional child diagnostic");return;
      }
      const args=parts(inside(attr.slice(1),"(")),s=stringToken(args[0]?.[0]??"");
      need(typeof s==="string"&&args[0].length===1,"diagnostic string");
      const value=s.split(/(\{\$\w+\})/).map((part,i)=>{
        if(i%2){
          const field=part.slice(2,-1),type=fields.get(field);
          need(type==="string"||type==="Ty","display field "+field);
          return field+(type==="Ty"?".to_string()":"");
        }
        need(!/[{}]/.test(part),"message interpolation");
        return q(part);
      }).join("+");
      if(attr[0]==="diag"){
        need(isTop&&!key&&!message&&(args.length===2||!module&&args.length===1),"diagnostic");
        if(args.length===1){message=value;return;}
        const id=read(args[1],"code=@code").code[0];
        need(/^E\d{4}$/.test(id)&&owner!.source().uses.some(u=>u.join("")==="userustc_errors::codes::*;"),"error code");
        message=value;code=id;return;
      }
      need(args.length===1&&(!key||fields.get(key)==="Span"),"span annotation");
      if(attr[0]==="label"&&key)labels.push(q(key)+":"+value);
      else if(attr[0]==="help")helps.push("{field:"+q(key||null)+",message:"+value+"}");
      else if(attr[0]==="note"&&!key)notes.push(value);
      else throw SyntaxError("unsupported diagnostic metadata "+attr[0]);
    }
    const annotations=new Map<string,Row[]>();
    for(const entry of parts(inside(d.row.slice(open)))){
      const {attrs,end}=attributes(entry);
      const a=read(entry.slice(end),"pub @key: @@@type"),key=typeName(a.key[0]);
      need(!fields.has(key),"unique field");
      const type=a.type.join("");
      if(type==="Span")fields.set(key,"Span");
      else if(type==="String")fields.set(key,"string");
      else if(type==="Ty<'a>"&&params==="<'a>")fields.set(key,"Ty");
      else{
        const m=/^Option<(\w+)(?:<'a>)?>$/.exec(type);
        need(m&&names.has(m[1])&&m[1]!==name&&isTop&&attrs.some(a=>a[0]==="subdiagnostic"),"nested diagnostic");
        fields.set(key,"ReturnType<typeof diagnostics."+m[1]+">|null");
      }
      annotations.set(key,attrs);
    }
    for(const attr of d.attrs.slice(1))meta(attr);
    for(const [key,attrs] of annotations)for(const attr of attrs)meta(attr,key);
    need(isTop?message&&primary:notes.length===1,"valid diagnostic kind");
    need(fields.size===args.length&&args.every(k=>fields.has(k)),"diagnostic fields "+name);
    const input=args.map(k=>k+":"+fields.get(k)).join(",");
    const values=slots.map(k=>fields.has(k)?k:"null").join(",");
    entries.push(`    export function ${name}(${input}){
        return new Message(${q(name)},new Fields(${values}),${message||notes[0]},${q(code||null)},${q(primary||null)},
            {${labels.join(",")}},[${helps.join(",")}],[${isTop?notes.join(","):""}]);
    }`);
  }
  need((!module||nested.size)&&top.length,"nested diagnostics");
  const params=slots.map((_,i)=>"F"+i),fields=slots.map((k,i)=>"public "+k+":"+params[i]);
  return `class Fields<${params.join(",")}>{constructor(${fields.join(",")}){}}
class Message<const Tag extends string,F,C,L,H,N>{
    constructor(readonly tag:Tag,readonly fields:F,readonly message:string,readonly code:C,readonly primary:string|null,
        readonly labels:L,readonly helps:H,readonly notes:N){}
}
export namespace diagnostics{
${entries.join("\n")}
}
export type Diagnostic=${top.map(n=>"ReturnType<typeof diagnostics."+n+">").join("|\n    ")};
`;
}
