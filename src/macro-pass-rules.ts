// These callbacks receive already matched ident, vis, expr and tt fragments.
// A signature is emitted with one space after each top-level separator;
// nested generic separators do not have this space.
import {groupEnd} from "./rust";
import {shape} from "./record-repetitions";
import {typeName} from "./record-fields";
import {quoted} from "./macro-transcribers";
import type {Row} from "./item-syntax";

export type PassRule={name:string;pattern:Row;first:number;stop:number;exported:boolean};
function need(value:unknown):asserts value{
  if(!value)throw SyntaxError("unsupported method callback rule");
}

export const signatures="[$(fn $@name:ident($($@param:ident: $@arg:ty),*);)*]";

export function passRule(source:string,t:Row,offsets:number[],r:PassRule){
  const {name,pattern,first,stop}=r;
  const one=shape(pattern,"[$($@pass:ident),*], $@self:ident, $@name:ident, $@params:tt");
  const many=shape(pattern,"$@passes:tt,"+signatures);
  const group=shape(pattern,"[$@v:vis $@name:ident, [$($@pass:ident: $@ctor:expr,)*]], $@methods:tt");
  const fields=one??many??group;
  need(fields&&r.exported);
  const names=Object.values(fields);
  need(names.every(k=>!["crate","rows","args","fn","s","i","f","source","Object","Reflect"].includes(k)&&typeName(k)===k)
    &&new Set(names).size===names.length);
  const notes:Row=[],literal=quoted(source,notes),args:Row=[];
  const q=(a:number,b:number)=>literal(offsets[a-1]+t[a-1].length,offsets[b]);
  if(one)args.push("rows: readonly string[]",one.self+": string",one.name+": string",one.params+": string");
  else if(many)args.push(many.passes+": string","rows: Table");
  else if(group)args.push(group.v+": string",group.name+": string","rows: Rows",group.methods+": Table");
  const used=new Set<string>(),steps:Row=[];
  function span(a:number,b:number,captures?:Set<string>):string{
    let text="",from=a;
    for(let i=a;i<b;i++){
      if(t[i]!=="$")continue;
      text+=q(from,i);
      const k=t[i+1];
      if(k==="("){
        const end=groupEnd(t,i+1),comma=t[end]===",";
        need(end+Number(comma)<b&&t[end+Number(comma)]==="*");
        if(captures){
          need(many&&comma);
          const body=t.slice(i+2,end-1);
          need(body[0]==="$"&&body[1]===many.param);
          if(body.length===2)text+='${args.replace(/: .*?(?=, |$)/g, "")}';
          else{
            need(body.length===5&&body[2]===":"&&body[3]==="$"&&body[4]===many.arg);
            text+='${args}';
          }
        }else{
          // Concatenation must not fuse identifiers from adjacent iterations.
          need(comma||[",",";","}"].includes(t[end-2]));
          const keys=new Set<string>();
          const body=span(i+2,end-1,keys);
          if(text.trim()||!steps.length)steps.push((steps.length?"    s += ":"    let s = ")+"`"+text+"`;");
          text="";
          if(many){
            need(!comma&&keys.has(many.name));
            steps.push("    for (const ["+many.name+", f] of Object.entries(rows)) {",
              '        const args = Reflect.get(f, "p");',"        s += `"+body+"`;","    }");
          }else if(comma){
            need(group&&body==="${"+group.pass+"}");
            steps.push('    for (let i = 0; i < rows.length; i++) s += (i ? ", " : "") + rows[i][0];');
          }else{
            const key=one?.pass??group?.pass;
            need(key&&keys.has(key));
            const capture=one?key:"["+key+(group&&keys.has(group.ctor)?", "+group.ctor:"")+"]";
            steps.push("    for (const "+capture+" of rows) s += `"+body+"`;");
          }
        }
        i=end+Number(comma);
      }else{
        if(k==="crate")need(t[i+2]==="::");
        else{
          need(names.includes(k));
          if(k===one?.pass||k===many?.name||k===group?.pass||k===group?.ctor)need(captures);
          if(many)need(k!==many.param&&k!==many.arg);
        }
        used.add(k);
        captures?.add(k);
        if(group&&k===group.methods)text+='[${source('+k+')}]';
        else text+="${"+k+"}";
        i++;
      }
      from=i+1;
    }
    return text+q(from,b);
  }
  const tail=span(first,stop);
  need(steps.length);
  if(tail.trim())steps.push("    s += `"+tail+"`;");
  if(used.has("crate"))args.push("crate: string");
  return [...notes,"export function "+name+"("+args.join(", ")+") {",...steps,"    return s;","}"].join("\n");
}
