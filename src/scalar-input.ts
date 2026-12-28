// Consuming adapters for CharIndices and unescape_str. The map/zip chains
// below are collected immediately, and neither closure can terminate early.
import {top} from "./fragment";
import type {Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import type {ScanEnv} from "./scalar-values";
import {need} from "./traversal-model";

export function unescapeCall(e:ScanEnv,t:Row){
  const a=shape(t,`rustc_literal_escaper::unescape_str(@s,|@range,@res|{
    match @res {
      Ok(@ch) if @ok && @chars.next().is_some_and(|@c| @ch==@c) => {
        @vec.push((@range,@ch));
      }
      _ => { @ok=false; @vec=vec![]; }
    }
  })`);
  need(a&&[a.s,a.ok,a.chars,a.vec].every(n=>e.aliases.has(n)),"scalar escape visitor");
  return `for (let {range: ${a.range}, res: ${a.res}} of unescape_chars(${a.s})) {
    if (${a.res} !== None && ${a.ok} && ${a.chars}.next() === ${a.res}) {
        let ${a.ch} = ${a.res};
        ${a.vec}.push(${a.range}, ${a.ch});
    } else {
        ${a.ok} = false;
        ${a.vec} = empty();
    }
}`;
}

export function collectInput(e:ScanEnv,t:Row,name:string){
  const first=top(t,"{"),second=groupEnd(t,first)+1;
  const a=shape(t.slice(0,first),"if @pre.is_empty()");
  need(a&&t[second-1]==="else"&&groupEnd(t,second)===t.length,"input map");
  const plain=shape(t.slice(first+1,second-2),`@input.char_indices().map(|(@idx,@c)|{
    let @i=@idx+@offset;
    (@i..@i+@c.len_utf8(),@idx,@c)
  }).collect()`);
  need(plain&&[a.pre,plain.input,plain.offset].every(n=>e.aliases.has(n)),"scalar indices");
  const zipped=shape(t.slice(second+1,-1),`@input.char_indices().zip(@pre)
    .map(|((@idx,@c),(@r,_))| (@r.start+@offset..@r.end+@offset,@idx,@c)).collect()`,
    {input:plain.input,pre:a.pre,offset:plain.offset});
  need(zipped,"zipped spans");
  const {input,idx,c,offset,i}=plain,{r}=zipped;
  return `let ${name} = new Map<usize, InputChar>();
{
    let ${idx} = 0;
    if (!${a.pre}.size) {
        for (let ${c} of ${input}) {
            let ${i} = ${idx} + ${offset};
            let size = len(${c});
            ${name}.set(${name}.size, new InputChar(rng(${i}, ${i} + size), ${idx}, ${c}));
            ${idx} += size;
        }
    } else {
        for (let ${c} of ${input}) {
            if (${name}.size === ${a.pre}.size) break;
            let ${r} = ${a.pre}.get(${name}.size).r;
            ${name}.set(${name}.size, new InputChar(rng(Number(${r}.start) + ${offset}, Number(${r}.end) + ${offset}), ${idx}, ${c}));
            ${idx} += len(${c});
        }
    }
}`;
}
