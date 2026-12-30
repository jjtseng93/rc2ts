// Each translated format string is a checked literal. Bind scalar
// captures in the order of the unescaped holes, and decode the literal
// sections once. Slicing only around ASCII braces preserves UTF-8 data.
type Scalar=string|boolean|number|bigint;
const templates=new Map<string,string[]>();
function parts(pattern:string){
  const fields:string[]=[];
  let start=0,text="";
  for(let open=0;open<pattern.length;open++){
    const ch=pattern.charCodeAt(open);
    if(ch!==123&&ch!==125)continue;
    if(pattern.charCodeAt(open+1)===ch){
      text+=pattern.slice(start,open+1);
      start=++open+1;
      continue;
    }
    const end=pattern.indexOf("}",open+1);
    if(ch===125||end<0)throw TypeError("invalid format argument");
    fields.push(text+pattern.slice(start,open));
    text="";
    start=end+1;
    open=end;
  }
  fields.push(text+pattern.slice(start));
  templates.set(pattern,fields);
  return fields;
}
export function format_str(pattern:string,...args:Scalar[]){
  const fields=templates.get(pattern)??parts(pattern);
  if(fields.length!==args.length+1)throw TypeError("invalid format arity");
  let text=fields[0];
  for(let i=0;i<args.length;i++)text+=String(args[i])+fields[i+1];
  return text;
}
