import { tsName } from "./rust";

type Param={id:string;type:string};
export type EnumDispatch={
  name:string; params:Param[]; result:string; arms:string[][]; macro:string; message:string; end:number;
};

// Recognize a complete tail match. The final binding receives the whole
// scrutinee, including both fields when it shadows the first parameter.
export function enumDispatch(tokens:string[],start:number):EnumDispatch|undefined {
  let i=start;
  function take(word:string) {
    if (tokens[i]!==word) return false;
    i++;
    return true;
  }
  function id() {
    const word=tokens[i];
    if (word && /^[a-zA-Z_]\w*$/.test(word) && word!=="_" && tsName(word)===word) {
      i++;
      return word;
    }
  }
  if (!take("fn")) return;
  const name=id();
  if (!name || !take("(")) return;
  const params:Param[]=[];
  do {
    const arg=id();
    if (!arg || !take(":")) return;
    const type=id();
    if (!type || params.some(p=>p.id===arg) || params.length===2) return;
    params.push({id:arg,type});
  } while (take(",") && tokens[i]!==")");
  if (!take(")") || !take("->")) return;
  const result=id(),pair=params.length===2;
  if (!result || !take("{") || !take("match")) return;
  if (pair && !take("(")) return;
  if (!take(params[0].id) || (pair && (!take(",") || !take(params[1].id) || !take(")"))) || !take("{")) return;
  const arms:string[][]=[];
  while (pair ? take("(") : tokens[i]===params[0].type && tokens[i+1]==="::") {
    const arm:string[]=[];
    for (const param of params) {
      if (arm.length && !take(",")) return;
      if (arm.length && take("_")) { arm.push("_"); continue; }
      if (!take(param.type) || !take("::")) return;
      const variant=id();
      if (!variant) return;
      arm.push(variant);
    }
    if ((pair && !take(")")) || !take("=>") || !take(result) || !take("::")) return;
    const value=id();
    if (!value || !take(",")) return;
    arms.push([...arm,value]);
  }
  const fallback=id();
  if (!arms.length || !fallback || !take("=>")) return;
  const macro=id();
  if (!macro || !take("!") || !take("(")) return;
  const message=tokens[i++];
  if (!/^"[^"\\{}]*\{:\?\}[^"\\{}]*"$/.test(message) || !take(",") || !take(fallback) || !take(")")) return;
  take(",");
  if (!take("}") || !take("}")) return;
  return {name,params,result,arms,macro,message,end:i};
}

export function renderDispatch(fn:EnumDispatch,variants:(type:string)=>readonly string[]|undefined) {
  const {name,params,result,arms,macro,message}=fn;
  const types=[...params.map(p=>p.type),result];
  const members=types.map(type=>new Set(variants(type)));
  const helper=params.length===2 ? "matchPair" : "matchOne";
  const args=params.map(p=>p.id);
  if ([name,macro,...args,...types].some(n=>n===helper || n==="Reflect") ||
      args.some(n=>types.includes(n) || n===macro)) throw new SyntaxError("列舉轉換名稱衝突 "+name);
  const signature=params.map(p=>p.id+": "+p.type).join(", ");
  const lines=["export const "+name+": ("+signature+") => "+result+" = "+helper+"(["];
  const seen=new Map<string,Set<string>>();
  for (const arm of arms) {
    const row=seen.get(arm[0]) ?? new Set<string>();
    const key=params.length===2 ? arm[1] : "_";
    if (row.has("_") || row.has(key) || (key==="_" && row.size))
      throw new SyntaxError("重疊的列舉分支 "+arm.join(", "));
    row.add(key);
    seen.set(arm[0],row);
    const fields=arm.map((variant,i)=>{
      if (variant==="_") return "null";
      if (!members[i].has(variant)) throw new SyntaxError("未知的列舉變體 "+types[i]+"::"+variant);
      return types[i]+"."+variant;
    });
    lines.push("    ["+fields.join(", ")+"],");
  }
  const debug=params.map(p=>"Reflect.get("+p.type+", "+p.id+")");
  const value=debug.length===1 ? debug[0] : "`(${"+debug.join("}, ${")+"})`";
  lines.push("], ("+args.join(", ")+") => "+macro+"("+message+", "+value+"));");
  return {helper,code:lines.join("\n")};
}
