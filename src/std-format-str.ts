// Each translated format string is a checked literal. Slicing only
// around ASCII braces preserves UTF-8 data. Explicit expressions are
// evaluated in source order before the implicit captures, even if a
// placeholder refers to a slot more than once.
type Scalar=string|boolean|number|bigint;
type Layout={fields:string[];specs:string[];slots:number[];captures:string[];positional:number};
const templates=new Map<string,Layout>();
export function formatLayout(pattern:string):Layout{
  const cached=templates.get(pattern);
  if(cached)return cached;
  const fields:string[]=[],specs:string[]=[],slots:number[]=[],captures:string[]=[];
  let start=0,text="",next=0,positional=0;
  for(let open=0;open<pattern.length;open++){
    const ch=pattern.charCodeAt(open);
    if(ch!==123&&ch!==125)continue;
    if(pattern.charCodeAt(open+1)===ch){
      text+=pattern.slice(start,open+1);
      start=++open+1;
      continue;
    }
    const end=pattern.indexOf("}",open+1);
    if(ch===125||end<0)throw SyntaxError("invalid format argument");
    fields.push(text+pattern.slice(start,open));
    const field=pattern.slice(open+1,end),colon=field.indexOf(":");
    const key=colon<0?field:field.slice(0,colon);
    specs.push(colon<0?"":field.slice(colon+1));
    if(!key||/^\d+$/.test(key)){
      const index=key?Number(key):next++;
      positional=Math.max(positional,index+1);
      slots.push(index);
    }else{
      let found=captures.indexOf(key);
      if(found<0)found=captures.push(key)-1;
      slots.push(-1-found);
    }
    text="";
    start=end+1;
    open=end;
  }
  fields.push(text+pattern.slice(start));
  const order=slots.map(i=>i<0?positional-1-i:i);
  const result={fields,specs,slots:order,captures,positional};
  templates.set(pattern,result);
  return result;
}
// The scalar Display fast path already has values in occurrence order.
export function format_str(pattern:string,...args:Scalar[]){
  const fields=formatLayout(pattern).fields;
  if(fields.length!==args.length+1)throw TypeError("invalid format arity");
  let text=fields[0];
  for(let i=0;i<args.length;i++)text+=String(args[i])+fields[i+1];
  return text;
}
