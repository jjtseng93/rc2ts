// Group selection and redaction policies come from the three Rust slices.
// The argument cursor must consume the next word only for a bare prefix.
import {bind,inside,print} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";

function words(t:Row){
  return parts(inside(t,"[")).map(row=>{
    const s=stringToken(row[0]);
    need(row.length===1&&s!==undefined,"expected string in flag list");
    return JSON.stringify(s);
  }).join(", ");
}
export function flagGroups(t:Row,note:(n:number,spaces:number)=>string){
  const a=bind(t,`
    pub fn @flags()->Option<(Vec<String>,bool)>{
      const @keep:&[&str]=&@@prefixes;
      const @drop:&[&str]=&@@skip;
      const @hide:&[&str]=&@@strip;
      let mut @args=std::env::args_os().map(|@os|@os.to_string_lossy().to_string());
      let mut @result=Vec::new();
      let mut @excluded=false;
      while let Some(@arg)=@args.next(){
        if let Some(@a)=@keep.iter().find(|@needle|@arg.starts_with(*@needle)){
          let @content=if @arg.len()==@a.len(){
            match @args.next(){Some(@next)=>@next,None=>continue,}
          }else if @arg.get(@a.len()..@a.len()+1)==Some("="){
            @arg[@a.len()+1..].to_string()
          }else{@arg[@a.len()..].to_string()};
          let @option=@content.split_once('=').map(|@s|@s.0).unwrap_or(&@content);
          if @drop.contains(&@option){@excluded=true;}else{
            @result.push(@a.to_string());
            @result.push(if @hide.contains(&@option){format!(@@redact)}else{@content});
          }
        }
      }
      if !@result.is_empty(){Some((@result,@excluded))}else{None}
    }`);
  need(a,"unknown flag group operation");
  const vars=["flags","keep","drop","hide","args","result","excluded","arg","a","content","option"].map(k=>typeName(a[k][0]));
  need(new Set(vars).size===vars.length&&vars.every(x=>!["str","std","Vec","Some","None"].includes(x))&&a.needle[0]!==a.arg[0],"shadowed flag binding");
  for(const k of ["os","needle","s","next"])typeName(a[k][0]);
  const text=stringToken(a.redact[0]),token="{"+a.option[0]+"}";
  need(text?.startsWith(token)&&!/[{}]/.test(text.slice(token.length)),"expected single named redaction argument");
  const render=(bits:TemplateStringsArray,...values:string[])=>bits.map((b,i)=>print(a,b)+(values[i]??"")).join("");
  return render`export function @flags(): Option<[Vec<String>, bool]> {
    const @keep = str.slice([${words(a.prefixes)}]);
    const @drop = str.slice([${words(a.skip)}]);
    const @hide = str.slice([${words(a.strip)}]);

    let @args = std.env.args_os().map(@os => @os.to_string_lossy().to_owned());
    let @result = Vec.new<String>();
    let @excluded = false;
    let @arg;
    while ((@arg = @args.next()) !== None) {
        let @a;
        if ((@a = @keep.iter().find(@needle => @arg!.starts_with(@needle))) !== None) {
            let @content;
            if (@arg.len() === @a.len()) {
${note(t.indexOf("match")+1,16)}                @content = @args.next();
                if (@content === None) continue;
            } else if (@arg.get(@a.len(), @a.len() + 1) === "=") {
${note(t.indexOf("[",t.indexOf("get"))+1,16)}                @content = @arg.slice(@a.len() + 1).to_owned();
            } else {
${note(t.indexOf("split_once"),16)}                @content = @arg.slice(@a.len()).to_owned();
            }
            let @option = @content.split_once('=').map(@s => @s[0]).unwrap_or(@content.to_string());
            if (@drop.contains(@option)) {
                @excluded = true;
            } else {
                @result.push(@a.to_string());
                @result.push(@hide.contains(@option)
                    ? @option + ${JSON.stringify(text!.slice(token.length))} : @content.to_string());
            }
        }
    }
    return @result.length ? Some([@result, @excluded]) : None;
}
`;
}
