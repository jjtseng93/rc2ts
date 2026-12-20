// These built-ins affect diagnostics, documentation, source formatting or
// optimization hints. None can expand an item, select a branch or change the
// layout. Keep this list shared by the flat and grouped item readers.
const lintLevels=new Set(["allow","warn","deny","forbid","expect"]);
const name=(s:string)=>/^(?:r#)?[\p{ID_Start}_]\p{ID_Continue}*$/u.test(s??"");
const literal=(s:string)=>/^(?:"[\s\S]*"|r(#{0,255})"[\s\S]*"\1)$/.test(s??"");

function lintList(row:string[]){
  if(!row.length)return false;
  let i=0;
  while(i<row.length){
    if(i>0&&row[i]==="reason"&&row[i+1]==="="){
      if(!literal(row[i+2]))return false;
      i+=3;
      return i===row.length||i===row.length-1&&row[i]===",";
    }
    if(!name(row[i++]))return false;
    while(row[i]==="::"){
      i++;
      if(!name(row[i++]))return false;
    }
    if(i<row.length&&row[i++]!==",")return false;
  }
  return true;
}

export function metadataAttribute(row:string[],place:"item"|"member"|"crate"="item"){
  const [kind,open,first]=row;
  const group=open==="("&&row.at(-1)===")";
  if(lintLevels.has(kind))return group&&lintList(row.slice(2,-1));
  if(kind==="rustfmt")return row.length===3&&open==="::"&&first==="skip";
  if(kind==="doc"){
    if(open==="=")return row.length===3&&literal(first);
    // Do not skip invocations such as doc = include_str!(...).
    if(!group||row.length<4)return false;
    return row.slice(2,-1).every(t=>name(t)||literal(t)||[",","=","(",")","::"].includes(t));
  }
  if(place==="crate"){
    if(kind==="feature"||kind==="register_tool"){
      const names=row.slice(2,-1);
      if(names.at(-1)===",")names.pop();
      return group&&names.length%2===1&&names.every((t,i)=>i%2?t===",":name(t));
    }
    if(kind==="recursion_limit")return row.length===3&&open==="="&&/^"\d+"$/.test(first);
    if(kind==="rustc_diagnostic_item")return row.length===3&&open==="="&&/^"\w+"$/.test(first);
    return false;
  }
  if(kind==="deprecated"){
    if(!open)return true;
    if(open==="=")return row.length===3&&literal(first);
    if(!group)return false;
    const seen=new Set<string>();
    for(let i=2;i<row.length-1;i+=4){
      const key=row[i];
      if(!["since","note"].includes(key)||seen.has(key)||row[i+1]!=="="||!literal(row[i+2])||
          i+3<row.length-1&&row[i+3]!==",")return false;
      seen.add(key);
    }
    return seen.size>0;
  }
  if(place==="member")return false;
  if(kind==="cold")return !open;
  if(kind==="must_use")return !open||open==="="&&row.length===3&&literal(first);
  if(kind==="inline")return !open||group&&row.length===4&&["always","never"].includes(first);
  return false;
}

// Report the behavior still needed instead of treating an attribute as
// a malformed derive. In particular, tests cannot simply be run at import.
export function attributeError(row:string[],inner=false){
  const name=row[0]+(row[1]==="::"?"::"+row[2]:"");
  if(inner)return SyntaxError("尚未支援的 crate 屬性 #!["+name+"]");
  if(["test","ignore","should_panic","bench"].includes(name))return SyntaxError("需要測試執行環境 #["+name+"]");
  if(["repr","link","link_name","unsafe","no_mangle","track_caller"].includes(name))
    return SyntaxError("需要處理配置或呼叫語意 #["+name+"]");
  return SyntaxError("尚未支援的項目屬性或巨集 #["+name+"]");
}

export function attributeComment(row:string[]){
  const text=row.join("").replace(/\r\n?|\n/g,"\n// ")
    .replaceAll("\u2028","\\u{2028}").replaceAll("\u2029","\\u{2029}");
  return "// "+text;
}
