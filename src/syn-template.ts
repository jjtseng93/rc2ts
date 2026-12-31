import {close,parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {groupEnd,identifierToken} from "./rust";
import {need} from "./traversal-model";

// A quoted interpolation can only refer to a lexical Rust binding. Lists
// require an explicit repetition, with the separator outside its group.
export type Lookup=(name:string,list?:boolean)=>string;
export type Join=(list:string,separator:string)=>string;
export function repeat(row:Row,i:number,lookup:Lookup,join?:Join){
  const end=groupEnd(row,i),body=row.slice(i+1,end-1);
  const comma=row[end]===",";
  need(row[end+Number(comma)]==="*","invalid quote repetition");
  const hashes=body.filter(t=>t==="#");
  const id=body[body.indexOf("#")+1];
  need(hashes.length===1&&identifierToken(id),"expected one repeated binding");
  let expr=lookup(typeName(id),true);
  if(body.length>2){
    const sub=quoted(body,()=>"item");
    expr="mapTokens("+expr+", item => "+sub+")";
  }
  const separator=JSON.stringify(comma?",":" ");
  return {expr:join?join(expr,separator):expr+".join("+separator+")",end:end+Number(comma)};
}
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
    const absolute=token==="::"&&["match",":",",","return","as","mut","=","=>"].includes(prev);
    if(line&&(absolute||![",",";",")","]",".","::",">","?","!"].includes(token)&&
        !["(","[","::","<",".","'","&","!","#"].includes(prev)))line+=" ";
    if(token==="#"&&(row[i+1]==="["||row[i+1]==="!"&&row[i+2]==="["))line+="#";
    else if(token==="#"){
      if(row[i+1]==="("){
        const x=repeat(row,i+1,lookup);
        line+="$"+"{"+x.expr+"}";i=x.end;
      }else{
        need(identifierToken(row[i+1]),"expected quote binding");
        line+="$"+"{"+lookup(typeName(row[++i]))+"}";
      }
    }else line+=token;
    if(token==="{"){newline();depth++;}
    if(token===";"||token==="}"&&row[i+1]!==",")newline();
  }
  need(!depth,"unbalanced quotation");
  if(code==="quote`")return code+line+"`";
  newline();
  return code+"\n`";
}

// gen_impl accepts a sequence of impls with @Self. Keep the Rust body
// quoted, but pass structural generic parameters to the runtime for merging.
export function generator(row:Row,lookup:Lookup,use:(name:string)=>void){
  const out:Row=[];
  let i=0;
  while(i<row.length){
    const first=i;
    while(row[i]==="#"&&row[i+1]==="[")i=groupEnd(row,i+1);
    const attrs=row.slice(first,i);
    need(!attrs.includes("$")&&!attrs.slice(1).includes("#"),"unexpected generated attributes");
    need(row[i++]==="gen"&&row[i++]==="impl","unsupported generic implementation");
    const params:Row=[];
    if(row[i]==="<"){
      const end=close(row,i)+1;
      for(const p of parts(row.slice(i+1,end-1))){
        need((p.length===1||p.length===2&&p[0]==="'")&&identifierToken(p.at(-1)),"invalid generic in derive");
        use("GenericParam");
        params.push('new GenericParam("'+(p.length===1?"Type":"Lifetime")+'", '+JSON.stringify(p.join(""))+')');
      }
      i=end;
    }
    const boundary=row.indexOf("for",i);
    need(boundary>i&&row[boundary+1]==="@"&&row[boundary+2]==="Self","missing derive target");
    const trait=quoted(row.slice(i,boundary),lookup);
    i=boundary+3;
    const open=row.indexOf("{",i);
    need(open>=i&&(open===i||row[i]==="where"),"unsupported derive constraint");
    const predicates=parts(row.slice(i+1,open)).map(t=>quoted(t,lookup));
    i=groupEnd(row,open);
    const body=quoted(row.slice(open+1,i-1),lookup);
    const prefix=attrs.length?", "+JSON.stringify(attrs.join(" ")):"";
    out.push("new Impl(["+params.join(", ")+"], "+trait+", ["+predicates.join(", ")+"], "+body+prefix+")");
  }
  need(out.length,"empty impl generation");
  return "["+out.join(",\n")+"]";
}
