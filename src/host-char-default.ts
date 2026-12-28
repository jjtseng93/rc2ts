export function escape_default(ch:string){
  if(ch==="\n")return "\\n";
  if(ch==="\t")return "\\t";
  if(ch==="\r")return "\\r";
  if(ch==="\\" || ch==="'" || ch==='"')return "\\"+ch;
  const n=ch.codePointAt(0)!;
  return n>=32 && n<=126?ch:"\\u{"+n.toString(16)+"}";
}
