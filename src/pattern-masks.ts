// A closed enum with at most 31 leaves fits a positive 32-bit bitset.
// Values used as ABI inputs retain their original tag. Only patterns and
// unobserved private fields become masks. Never inspect an ignored payload.
import {bind,inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {parts as alternatives} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {need} from "./traversal-model";

export function labels(body:Row){
  const keys=parts(inside(body),true).map(p=>read(p,"@name").name[0]);
  distinct(keys);
  need(keys.length>0,"empty enum");
  return keys;
}
export function maskEnum(name:string,body:Row,nested=new Map<string,string[]>()){
  const ids:string[]=[],members:string[]=[];
  const patterns=new Map<string,{key:string,bits:number}>();
  const tuples=new Map<string,{type:string,values:readonly string[]}>();
  let next=0;
  for(const p of parts(inside(body),true)){
    const field=bind(p,"@key(@type)");
    const record=bind(p,"@key @@fields");
    const id=(field??record??read(p,"@key")).key[0];
    if(record&&!field){
      // A record pattern may ignore all fields, but must use { .. }.
      const names=parts(inside(record.fields)).map(v=>read(v,"@label:@@@type").label[0]);
      need(names.length,"empty record pattern");
      distinct(names);
    }
    const key=name+"."+id;
    ids.push(id);
    if(field){
      const type=field.type[0],values=nested.get(type);
      need(values?.length&&next+values.length<=31,"unbounded nested enum");
      tuples.set(id,{type,values});
      const first=1<<next;
      let all=0;
      for(const child of values){
        const bits=1<<next++;
        patterns.set(id+"("+type+"::"+child+")",{key:key+"("+type+"."+child+")",bits});
        all|=bits;
      }
      members.push(id+":(v?:"+type+")=>v===undefined?"+all+":"+first+"<<v");
      patterns.set(id+"(..)",{key:key+"()",bits:all});
    }else{
      need(next<31,"large pattern enum");
      const bits=1<<next++;
      members.push(id+":"+bits);
      patterns.set(id+(p.length===1?"":"{..}"),{key,bits});
    }
  }
  distinct(ids);
  const all=2**next-1;
  function parse(p:Row){
    if(p.length===1&&(p[0]==="_"||p[0]===".."))return {bits:all,code:"_"};
    let bits=0;
    const code=alternatives(p,"|").map(path=>{
      const entry=patterns.get(path.slice(2).join(""));
      need(path[0]===name&&path[1]==="::"&&entry&&!(entry.bits&bits),"unknown or overlapping "+name+" pattern");
      bits|=entry.bits;
      return entry.key;
    }).join("|");
    need(bits,"empty pattern");
    return {bits,code};
  }
  const code="type "+name+"=number\nconst "+name+"={\n    "+members.join(",\n    ")+"\n}";
  const masks=(alias=name)=>{
    need(!tuples.size,"expected flat discriminant projection");
    return "export enum "+alias+" {\n    "+members.map(m=>m.replace(":","=")).join(",\n    ")+"\n}";
  };
  need(all,"missing pattern variants");
  return {parse,code,masks,tuples,all,ids};
}
