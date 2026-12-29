export class BufferString {
  value="";
  static from(s:string){const text=new BufferString();text.push_str(s);return text;}
  static with_capacity(_capacity:number){return new BufferString();}
  static new(){return new BufferString();}
  pop(){
    const n=this.value.length;
    if(n===0)return;
    const pair=n>1&&this.value.codePointAt(n-2)!>0xffff;
    const ch=this.value.slice(pair?n-2:n-1);
    this.value=this.value.slice(0,n-ch.length);
    return ch;
  }
  clear(){this.value="";}
  is_empty(){return this.value.length===0;}
  push(ch:string){this.value+=ch;}
  push_str(s:string){this.value+=s;}
  extend(s:string){this.value+=s;}
}
