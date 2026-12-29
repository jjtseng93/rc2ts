// Demo metadata belongs to the source. Only the final comment block is
// reserved, so ordinary Rust programs need no annotations or registration.
export interface DemoCase {
  args:string[];
  input?:string;
  stdout:string;
}
export interface Demo {
  description:string;
  defaults?:string;
  usage?:string;
  cases:DemoCase[];
}

function fields(line:string,tag:string,allowed:string[]):Record<string,unknown>{
  const prefix="// @"+tag+" ";
  if(!line.startsWith(prefix))throw Error("expected "+prefix+"{...}");
  const data=JSON.parse(line.slice(prefix.length));
  if(!data||typeof data!=="object"||Array.isArray(data))throw Error("invalid @"+tag+" object");
  for(const key of Object.keys(data))if(!allowed.includes(key))throw Error("unknown @"+tag+" field "+key);
  return data;
}

function label(text:unknown):text is string{
  return typeof text==="string"&&text.trim().length>0&&!/[\x00-\x1f\x7f]/.test(text);
}

export function parseDemo(source:string):Demo|undefined{
  const lines=source.trimEnd().split(/\r?\n/);
  let at=lines.length;
  while(at>0&&/^\/\/ @(demo|case)\b/.test(lines[at-1]))at--;
  if(at===lines.length)return;
  const {description,defaults,usage}=fields(lines[at++],"demo",["description","defaults","usage"]);
  if(!label(description)||defaults!==undefined&&!label(defaults)||usage!==undefined&&!label(usage)||
      defaults!==undefined&&usage!==undefined)throw Error("invalid @demo description or arguments");
  const cases:DemoCase[]=[];
  for(;at<lines.length;at++){
    const {args,input,stdout}=fields(lines[at],"case",["args","input","stdout"]);
    if(!Array.isArray(args)||!args.every(arg=>typeof arg==="string"&&!arg.includes("\0"))||
        typeof stdout!=="string"||input!==undefined&&typeof input!=="string")
      throw Error("invalid @case args, input or stdout");
    if(args.includes("$file")!==(input!==undefined))throw Error("@case input requires a $file argument and vice versa");
    cases.push({args,input,stdout});
  }
  if(!cases.length)throw Error("missing @case after @demo");
  return {description,defaults,usage,cases};
}

export function demoDescription(file:string,source:string){
  const flag="--demo-"+file.slice(0,-3)+"  examples/"+file;
  const spec=parseDemo(source);
  if(!spec)return flag+"  交叉比對輸出（無獨立期望值）";
  const args=spec.defaults?"  預設參數 ["+spec.defaults+"]":spec.usage?"  參數 ["+spec.usage+"]":"";
  const output=spec.cases[0].stdout.replace(/\r?\n$/,"").replace(/\r?\n/g," / ");
  return flag+"  "+spec.description+args+(spec.usage?"  範例":"")+"  → "+(output||"(empty)");
}
