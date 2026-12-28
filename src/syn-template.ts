// Turn literal quote! syntax into inert Rust token streams. Reject every
// unsupported interpolation before any generated source is written.
import {close,parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {groupEnd,identifierToken} from "./rust";
import {need} from "./traversal-model";

export type Lookup=(name:string)=>string;
export function quoted(row:Row,lookup:Lookup){
  let code="quote`",line="",depth=0;
  const newline=()=>{
    if(!line)return;
    code+="\n"+"    ".repeat(depth+1)+line;line="";
  };
  for(let i=0;i<row.length;i++){
    const token=row[i];
    need(!/[\\`$]/.test(token),"unsupported quote escape");
    if(token==="}"){newline();depth--;}
    const prev=row[i-1];
    if(line&&(token==="::"&&["match",":",",","return","as","=","=>"].includes(prev)||![",",";",")","]",".","::",">","?","!"].includes(token)&&
        !["(","[","::","<",".","'","&","!"].includes(prev)))line+=" ";
    if(token==="#"){
      need(identifierToken(row[i+1]),"expected quote binding");
      line+="$"+"{"+lookup(typeName(row[++i]))+"}";
    }else line+=token;
    if(token==="{"){newline();depth++;}
    if(token===";"||token==="}"&&row[i+1]!==",")newline();
  }
  need(!depth,"unbalanced quotation");
  return code+(line&&code==="quote`"?line:line?"\n    "+line+"\n":code==="quote`"?"":"\n")+"`";
}

// gen_impl accepts a sequence of impls with @Self. Keep the Rust body
// quoted, but pass structural generic parameters to the runtime for merging.
export function generator(row:Row,lookup:Lookup){
  const out:Row=[];
  let i=0;
  while(i<row.length){
    need(row[i++]==="gen"&&row[i++]==="impl"&&row[i]==="<","unsupported generic implementation");
    const end=close(row,i)+1,params=parts(row.slice(i+1,end-1)).map(p=>{
      need((p.length===1||p.length===2&&p[0]==="'")&&identifierToken(p.at(-1)),"invalid generic in derive");
      return 'new GenericParam("'+(p.length===1?"Type":"Lifetime")+'", '+JSON.stringify(p.join(""))+')';
    });
    i=end;
    const boundary=row.indexOf("for",i);
    need(boundary>i&&row[boundary+1]==="@"&&row[boundary+2]==="Self","missing derive target");
    const trait=quoted(row.slice(i,boundary),lookup);
    i=boundary+3;
    const open=row.indexOf("{",i);
    need(open>=i&&row[i]==="where","unsupported derive constraint");
    const predicates=parts(row.slice(i+1,open)).map(t=>quoted(t,lookup));
    i=groupEnd(row,open);
    const body=quoted(row.slice(open+1,i-1),lookup);
    out.push("new Impl(["+params.join(", ")+"], "+trait+", ["+predicates.join(", ")+"], "+body+")");
  }
  need(out.length,"empty impl generation");
  return "["+out.join(",\n")+"]";
}
