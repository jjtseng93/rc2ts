// Evaluate format arguments at the call site. Invoke each formatter only
// when its slot is reached, and propagate the first error unchanged.
import type {std} from "./host-atomic-words";
import {quoted} from "./host-numbers";
import {formatLayout} from "./std-format-str";

type Formatter=std.fmt.Formatter;
type Written=std.fmt.Result;
type Argument=string|number|bigint|boolean;

export function debugString(f:Formatter,text:string):Written{
  let result=f.write_char('"');
  if(!result.ok)return result;
  let begin=0;
  for(let i=0;i<text.length;){
    const unit=text.charCodeAt(i),start=i++;
    if(unit>=32&&unit<=126&&unit!==34&&unit!==92)continue;
    if(unit>=0xd800&&unit<0xdc00)i++;
    const c=text.slice(start,i),escaped=quoted(c).slice(1,-1);
    if(escaped!==c){
      result=f.write_str(text.slice(begin,start));
      if(!result.ok)return result;
      result=f.write_str(escaped);
      if(!result.ok)return result;
      begin=i;
    }
  }
  result=f.write_str(text.slice(begin));
  return result.ok?f.write_char('"'):result;
}
function writeValue(f:Formatter,spec:string,value:Argument):Written{
  if(spec==="?")return typeof value==="string"?debugString(f,value):f.write_str(String(value));
  if(!spec)return f.write_str(String(value));
  if(typeof value!=="number"&&typeof value!=="bigint")throw TypeError("expected an unsigned integer");
  const hex=spec.endsWith("x")||spec.endsWith("X"),width=Number(hex?spec.slice(0,-1):spec);
  const digits=typeof value==="bigint"?value.toString(hex?16:10):Number(value).toString(hex?16:10);
  for(let i=digits.length;i<width;i++){
    const result=f.write_char("0");
    if(!result.ok)return result;
  }
  return f.write_str(spec.endsWith("X")?digits.toUpperCase():digits);
}
export function write_fmt(f:Formatter,pattern:string,...args:Argument[]):Written{
  return writeArguments(f,pattern,args);
}
export function writeArguments(f:Formatter,pattern:string,args:Argument[]):Written{
  const {slots,fields,specs,captures,positional}=formatLayout(pattern);
  if(positional+captures.length!==args.length)throw TypeError("invalid format arity");
  for(let i=0;i<slots.length;i++){
    if(fields[i]){
      const result=f.write_str(fields[i]);
      if(!result.ok)return result;
    }
    const argument=args.at(slots[i]);
    if(argument===undefined)throw TypeError("missing format argument");
    const result=writeValue(f,specs[i],argument);
    if(!result.ok)return result;
  }
  const tail=fields[slots.length];
  return tail||!slots.length?f.write_str(tail):{ok:true,value:undefined};
}
