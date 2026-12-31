import {groupEnd,tsName} from "./rust";

function safe(id:string) {
  return !!id && /^[a-zA-Z_]\w*$/.test(id) && tsName(id)===id &&
    !["constructor","__proto__","prototype","assert","self"].includes(id);
}

// A two-field record joining a generic value and a lifetime-bound argument.
export function pairedRecord(tokens:string[],start:number) {
  const params=tokens.slice(start,start+6);
  const region=params[2],param=params[4];
  if (params.join(" ")!=="< ' "+region+" , "+param+" >" || tokens[start+6]!=="{") return;
  const i=start+7,field=tokens[i+1],value=tokens[i+3],arg=tokens[i+9],type=tokens[i+11];
  if (![field,value,arg,type].every(safe)) return;
  const fields="pub "+field+" : "+value+" < "+param+" > , pub "+arg+" : "+type+" < ' "+region+" >";
  if (tokens.slice(i,groupEnd(tokens,start+6)-1).join(" ").replace(/ ,$/,"")===fields)
    return {field,value,arg,type};
}

export type RecordMethod={
  name:string;owner:string;param:string;bound:string;region:string;arg:string;type:string;result:string;
  predicates:string[];optional:string;message:string;field:string;source:string;row:string[];
};

// Parse the complete method before projecting it. In particular the assertion
// must refer to the same metadata field that is passed to the diagnostic.
export function recordMethods(tokens:string[],start:number,end:number) {
  const methods:RecordMethod[]=[];
  const param=tokens[start+2],bound=tokens[start+4],owner=tokens[start+6];
  if (tokens[start+1]!=="<" || tokens[start+3]!==":" || tokens[start+5]!==">" ||
      tokens.slice(start+7,start+11).join(" ")!=="< "+param+" > {" || ![param,bound,owner].every(safe)) return methods;
  for (let j=start+11;j<end-1;j++) {
    if (["(","[","{"].includes(tokens[j])) { j=groupEnd(tokens,j)-1; continue; }
    if (tokens[j]!=="pub" || tokens[j+1]!=="fn" || tokens[j+3]!=="<") continue;
    const name=tokens[j+2],region=tokens[j+5],arg=tokens[j+10],type=tokens[j+12],result=tokens[j+19];
    if (![name,region,arg,type,result].every(safe)) continue;
    let i=j+3;
    function take(...parts:string[]) {
      for (const part of parts) if (tokens[i++]!==part) return false;
      return true;
    }
    if (!take("<","'",region,">","(","self",",",arg,":",type,"<","'",region,">",")","->",
              result,"<","'",region,",",param,">","{","assert","!","(")) continue;
    const predicates:string[]=[];
    while (tokens[i]===arg && safe(tokens[i+2]) && tokens.slice(i+3,i+6).join(" ")==="( ) ||") {
      const pred=tokens[i+2];
      if (!take(arg,".",pred,"(",")","||")) { predicates.length=0; break; }
      predicates.push(pred);
    }
    const optional=tokens[i+2];
    if (!predicates.length || !safe(optional) || !take("self",".",optional,".","is_none","(",")",",")) continue;
    const message=tokens[i++];
    if (!/^"[^"\\{}]*\{:\?\}[^"\\{}]*\{\w+:\?\}[^"\\{}]*"$/.test(message) || !message.includes("{"+arg+":?}")) continue;
    if (!take(",","self",".",optional)) continue;
    if (tokens[i]===",") i++;
    if (!take(")",";",result,"{")) continue;
    const field=tokens[i];
    if (!safe(field) || !take(field,":","self",",",arg,"}","}")) continue;
    const source=tokens.slice(start,start+11).concat(tokens.slice(j,i),"}").join(" ");
    methods.push({name,owner,param,bound,region,arg,type,result,predicates,optional,message,field,source,row:tokens.slice(j,i)});
    j=i-1;
  }
  return methods;
}

export function recordMethodBody(m:RecordMethod) {
  const {name,owner,param,region,arg,type,result,predicates,optional,message,field}=m;
  const output=result+"<$"+region+", "+param+">";
  const condition=[...predicates.map(id=>arg+"."+id+"()"),"self."+optional+" === null"].join(" || ");
  return [
    "export function "+name+"<$"+region+", "+param+">(self: "+owner+"<"+param+">, "+arg+": "+type+"<$"+region+">): "+output+" {",
    "    assert("+condition+",","        "+message+", self."+optional+", "+arg+");",
    "    return { "+field+": self, "+arg+" } as "+output+";","}","",
  ].join("\n");
}

export function renderRecordMethod(m:RecordMethod,view:string,compat:string) {
  return [
    "import type { "+m.owner+", "+m.result+", "+m.type+" } from "+JSON.stringify(view)+";",
    "import { assert } from "+JSON.stringify(compat)+";","",recordMethodBody(m),
  ].join("\n");
}
