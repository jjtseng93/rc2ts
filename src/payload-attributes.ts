import {identifierName,identifierToken} from "./rust";

// The caller has already resolved this helper on the current derive.
// Keep its metadata inert. A bare value after "=" must still resolve to
// a source constant, even when it appears on a field or an enum variant.
export function helperArguments(tokens:string[],start:number,member:boolean){
  let i=start;
  const constants:number[]=[],keys=new Set<string>();
  function take(word:string){
    if(tokens[i]!==word)return false;
    i++;
    return true;
  }
  function expect(word:string){
    if(!take(word))throw SyntaxError("預期 "+word+"，讀到 "+(tokens[i]??"檔案結尾"));
  }
  const literal=()=>/^(?:"[\s\S]*"|r(#{0,255})"[\s\S]*"\1)$/.test(tokens[i]??"");
  function string(){
    if(!literal())throw SyntaxError("預期屬性字串常值");
    i++;
  }
  function ident(){
    if(!identifierToken(tokens[i]))throw SyntaxError("預期屬性名稱");
    return identifierName(tokens[i++]).normalize("NFC");
  }
  function option(){
    const key=ident();
    if(keys.has(key))throw SyntaxError("重複屬性參數 "+key);
    keys.add(key);
    if(take("(")){
      // A list of replacement strings is metadata. Reject arbitrary
      // expressions and nested calls rather than trying to evaluate them.
      string();
      while(take(",")&&tokens[i]!==")")string();
      expect(")");
    }else{
      expect("=");
      if(literal())string();
      else{constants.push(i);ident();}
    }
  }
  if(!member||tokens[i]==="("){
    expect("(");
    if(!member||literal())string();
    else if(tokens[i+1]==="=")option();
    else ident();
    while(take(",")&&tokens[i]!==")")option();
    expect(")");
  }
  return {end:i,constants};
}
