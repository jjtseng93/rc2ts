// The foreground ANSI subset used by anstyle's Display and alternate
// Display (reset). Write exact UTF-8 bytes into the caller's Vec<u8>.
export enum AnsiColor {
  Black=30,Red,Green,Yellow,Blue,Magenta,Cyan,White,
  BrightBlack=90,BrightRed,BrightGreen,BrightYellow,BrightBlue,BrightMagenta,BrightCyan,BrightWhite
}
export const Color={Ansi(value:AnsiColor){return value;}};
export enum Effects {BOLD=1,DIMMED=2,ITALIC=4,UNDERLINE=8,STRIKETHROUGH=2048}
export class Style{
  private constructor(private readonly fg:AnsiColor|null,private readonly effect:Effects|null){}
  static new(){return new Style(null,null);}
  fg_color(fg:AnsiColor|null){return new Style(fg,this.effect);}
  effects(effect:Effects){return new Style(this.fg,effect);}
  render(){
    const value=this.effect??0;
    let effects="";
    if(value&Effects.BOLD)effects+="\x1b[1m";
    if(value&Effects.DIMMED)effects+="\x1b[2m";
    if(value&Effects.ITALIC)effects+="\x1b[3m";
    if(value&Effects.UNDERLINE)effects+="\x1b[4m";
    if(value&Effects.STRIKETHROUGH)effects+="\x1b[9m";
    return this.fg===null?effects:effects+"\x1b["+this.fg+"m";
  }
  render_reset(){return this.fg===null&&this.effect===null?"":"\x1b[0m";}
}
function encode(text:string):Buffer{return Buffer.from(text);}
export function write_ansi(buf:number[],style:Style,text:string){
  const bytes=encode(style.render()+text+style.render_reset());
  for(let i=0;i<bytes.length;i++)buf.push(bytes[i]);
}
