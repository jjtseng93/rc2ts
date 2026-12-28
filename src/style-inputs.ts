import {includes} from "./clock-inputs";
import {AnsiColor} from "./host-style";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";

// Resolve both the public paths and the types used inside their definitions.
// Reject a different foreground encoding, rendering order, or reset policy.
export function ansiInputs(ctx:RecordIndex){
  const s=ctx.scope,write=s.find(["Write"]),io=s.find(["io","Result"]);
  ensure(write?.kind==="trait"&&write.owner.id==="core::io::write"&&write.name==="Write"&&
    io?.kind==="type"&&io.owner.id==="core::io::error"&&io.name==="Result");
  let registry="";
  function api(name:string,kind:string){
    const b=s.find([name]);ensure(b&&b.kind===kind&&b.name===name&&sameBinding(s.find(["anstyle",name]),b));
    const row=b.owner.packageTokens?.();
    ensure(row&&b.owner.registry?.startsWith("anstyle-"));
    registry||=b.owner.registry!;ensure(b.owner.registry===registry);
    return row;
  }
  const colors=api("AnsiColor","enum"),effects=api("Effects","struct"),style=api("Style","struct");
  ensure(includes(effects,"pub const DIMMED: Self = Self(1 << 1);")&&
    includes(effects,'name:"DIMMED",escape:escape!("2")')&&
    includes(style,"pub const fn fg_color(mut self, fg:Option<crate::Color>)->Self")&&
    includes(style,"pub const fn effects(mut self, effects:crate::Effects)->Self")&&
    includes(style,"self.effects.render().fmt(f)?;if let Some(fg)=self.fg{fg.render_fg().fmt(f)?;}")&&
    includes(style,"if f.alternate(){self.render_reset().fmt(f)}else{self.fmt_to(f)}")&&
    includes(style,'if self!=Self::new(){RESET}else{""}'));
  function color(key:string){
    const n=AnsiColor[key as keyof typeof AnsiColor];
    ensure(typeof n==="number"&&includes(colors,'Self::'+key+'=>escape!("'+Math.floor(n/10)+'","'+n%10+'")'));
    return "AnsiColor."+key;
  }
  return {api,color,colors,effects};
}
export function styleInputs(ctx:RecordIndex,lexer:string,strip:string,tokenize:string){
  const s=ctx.scope,{api,color}=ansiInputs(ctx);
  ensure(includes(api("Color","enum"),"Ansi(AnsiColor)"));
  const source=s.find([tokenize]);ensure(source?.owner.local);
  const owner=source.owner;
  function binding(name:string,kind:string){
    const b=s.find([lexer,name]);
    ensure(b?.owner===owner&&b.kind===kind&&b.name===name);
    return b;
  }
  for(const name of [strip,tokenize]){
    const b=binding(name,"fn"),decl=owner.source().items.get(name);ensure(decl&&sameBinding(s.find([name]),b));
    const row=decl.row.slice(decl.start);
    ensure(shape(row.slice(0,row.indexOf("{")),name===strip?"fn @id(@s:&str)->Option<usize>":
      "fn @id(@s:&str,@mode:FrontmatterAllowed,)->impl Iterator<Item=Token>"));
    ensure(ctx.recordExport?.(owner,name,"export function "+name+"("));
  }
  ensure(sameBinding(s.find(["LiteralKind"]),binding("LiteralKind","enum")));
  binding("TokenKind","enum");binding("FrontmatterAllowed","enum");
  function variant(path:Row,field?:string,ignored?:string){
    const b=s.variant(path);
    ensure(b?.owner===owner&&b.name===path.at(-2)&&b.variant===path.at(-1));
    if(ignored)ensure(includes(owner.source().items.get(b.name)!.row,b.variant+"{"+field+":LiteralKind,"+ignored+":u32"));
    if(field)ensure(includes(owner.source().items.get(b.name)!.row,b.variant+"{"+field+":"));
  }
  return {color,variant,spec:ctx.link(owner)};
}
