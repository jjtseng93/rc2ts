// Retain comments separately from the balanced token groups used for
// declaration matching. Emit them in their original order at the next
// declaration, method or statement boundary.
import {type Row} from "./item-syntax";
import {attributes,declaration,type Declaration} from "./record-index";
import {itemEnd} from "./rust";
import {readDirective,visibility,type Directives,type Use} from "./use";

export type Entry={d:Declaration;at:number;kind:string};
export function implementationItems(tokens:Row,kinds:Row,requireImpl=true,reexports=false){
  const row:Row=[],comments=new Map<number,Row>();
  const groups:Use[][]=[],items:Entry[]=[];
  for(const token of tokens){
    if(token.startsWith("//"))comments.set(row.length,[...comments.get(row.length)??[],token]);
    else row.push(token);
  }
  for(let i=0;i<row.length;){
    const start=visibility(row,attributes(row,i).end).end,kind=row[start],end=itemEnd(row,start);
    if(end<=start)return;
    if(kind==="use"&&(start===i||reexports&&start===i+1&&row[i]==="pub")&&!items.length){
      const dir:Directives={uses:[],modules:[]};
      if(readDirective(row,i,dir)!==end||dir.uses.some(u=>u.vis&&!reexports||u.extern))return;
      groups.push(dir.uses);
    }else{
      if(!kinds.includes(kind)){
        if(!kinds.includes("!"))return;
        let name=start+Number(row[start]==="::");
        while(row[name+1]==="::")name+=2;
        if(row[name+1]!=="!"||row[name+2]!=="{")return;
      }
      items.push({d:declaration(row.slice(i,end)),at:i,kind});
    }
    i=end;
  }
  if(requireImpl&&!items.some(e=>e.kind==="impl"))return;
  const pending=[...comments];let cursor=0;
  function notes(end:number){
    const lines:Row=[];
    while(cursor<pending.length&&pending[cursor][0]<end)lines.push(...pending[cursor++][1]);
    return lines;
  }
  return {items,groups,notes};
}
