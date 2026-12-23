// Record the lexical call positions before the host expression reader
// splits statements into rows. Reject a skipped expansion or a mismatch
// instead of guessing the caller from a generated JavaScript stack.
import type {Row} from "./item-syntax";

export type HostSource={text:string;offsets:readonly number[]};
type Site={name:string;line:number;column:number};

export class CallerSites{
  readonly tracked=new Set<string>();
  private sites:Site[]=[];
  private at=0;
  private line=1;
  private column=1;
  private offset=0;
  private forward=false;
  constructor(private source:HostSource,readonly path:string,readonly alias:string){}
  private note(name:string,index:number){
    const to=this.source.offsets[index],s=this.source.text;
    if(to===undefined||to<this.offset)throw SyntaxError("unavailable source position");
    // Rust counts Unicode scalar values, including combining marks. A tab
    // has width one. CRLF advances one line and a leading BOM is removed.
    while(this.offset<to){
      const c=s.codePointAt(this.offset)!;
      if(c===10){this.line++;this.column=1;}
      else if(this.offset||c!==0xfeff)this.column++;
      this.offset+=c>0xffff?2:1;
    }
    this.sites.push({name,line:this.line,column:this.column});
  }
  enter(name:string,body:Row,start:number){
    this.forward=this.tracked.has(name);
    this.at=0;
    this.sites=[];
    for(let i=0;i<body.length;i++){
      const t=body[i];
      if(t===this.alias&&body[i+1]==="::"&&body[i+2]==="caller"&&body[i+3]==="(")
        this.note(t+"::caller",start+i);
      else if(this.tracked.has(t)&&body[i+1]==="("&&body[i-1]!=="::"&&body[i-1]!==".")this.note(t,start+i);
      else if(["file","line","column"].includes(t)&&body[i+1]==="!")this.note(t+"!",start+i);
    }
  }
  private next(name:string){
    const position=this.sites[this.at++];
    if(!position||position.name!==name)throw SyntaxError("unverified caller "+name);
    return position;
  }
  caller(name:string){
    const {line,column}=this.next(name);
    return this.forward?"$caller":this.alias+".caller($file, "+line+", "+column+")";
  }
  macro(name:string){
    const site=this.next(name+"!");
    if(name==="file")return "$file";
    if(name==="line"||name==="column")return String(site[name]);
    throw SyntaxError("unknown location macro");
  }
  end(){
    if(this.at!==this.sites.length)throw SyntaxError("unconsumed source position");
  }
}
