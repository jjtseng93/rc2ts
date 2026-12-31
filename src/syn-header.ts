// For a syn test provider, project each whole tagged quote template to a
// literal before the regular top-level TS header scan. Only interpolation
// forms emitted by SynSource and the model's field projection are accepted.
// Reject any other backtick, including nested templates.
export function syntaxHeader(source:string){
  const ts=new Bun.Transpiler({loader:"ts"}).scan(source);
  if(!ts.imports.some(v=>v.path==="@rc2ts/syn-model"))return "";
  const literal=/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/u;
  const interpolation=/^\$\{(?:"(?:[^"\\]|\\.)*"|(?:quoted\()?[$_\p{ID_Start}][$\p{ID_Continue}]*(?:\.[$_\p{ID_Start}][$\p{ID_Continue}]*|\[\d+\])*\)?)\}/u;
  let result="",start=0;
  for(let i=0;i<source.length;){
    if(source.startsWith("//",i)){
      const next=source.indexOf("\n",i);
      i=next<0?source.length:next+1;
    }else if(source[i]==='"'||source[i]==="'"){
      const token=source.slice(i).match(literal);
      if(!token)return "";
      i+=token[0].length;
    }else if(source[i]==="`"){
      const raw=source.slice(i-5,i)==="quote";
      if(!raw&&!source.slice(0,i).endsWith("new TokenStream("))return "";
      result+=source.slice(start,i)+'""';
      for(i++;i<source.length&&source[i]!=="`";){
        if(source[i]==="\\"){
          if(raw||!["r","\\","`","$"].includes(source[i+1]))return "";
          i+=2;
          continue;
        }
        if(source.startsWith("${",i)){
          const token=source.slice(i).match(interpolation);
          if(!token)return "";
          i+=token[0].length;
        }else i++;
      }
      if(source[i]!=="`")return "";
      start=++i;
    }else i++;
  }
  return result+source.slice(start);
}
