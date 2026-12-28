import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {attributes,declaration} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

// Structural conversions from pairs of u64 fields. Under a Rust wrapping
// operation each intermediate result narrows before the next operation.
export function pairMethods(body:Row,m:Capture,sigs:Row,notes:(i:number)=>Row,offset:number){
  const out=["export const "+m.name+" = impl."+m.name+"({"];
  const seen=new Set<string>();
  const wide=(target:string)=>"u128.from("+target+"._1) << 64n | u128.from("+target+"._0)";
  const mul=(field:number,other:string,k:string)=>
    "new u64(new u64(self._"+field+").wrapping_mul("+k+"n)).wrapping_add("+other+")";
  for(let i=0;i<body.length;){
    const end=itemEnd(body,attributes(body,i).end),d=declaration(body.slice(i,end));
    const a:Capture={...m},row=d.row.slice(d.start);
    need((d.vis==="pub"||d.vis==="crate")&&d.attrs.every(x=>shape(x,"inline")),"word pair method attributes");
    const n=memberName(row[1]);
    need(!seen.has(n)&&n!=="constructor","duplicate pair method");
    seen.add(n);
    const emit=(signature:string,head:string,code:Row)=>{
      const sub=(s:string)=>substitute(s,a);
      sigs.push(JSON.stringify(n)+sub(signature));
      out.push(...notes(offset+end).map(indent),indent(n+sub(head)+" {"),...code.map(sub).map(indent).map(indent),"    },");
    };
    const one=(ty:string,expr:string)=>emit("(self: @name): "+ty,"(self): "+ty,["return "+expr]);
    const pair=(lines:Row)=>emit("(self: @name, @other: @name): @name","(self, @other: @name): @name",lines);
    const scale=row[row.indexOf("wrapping_mul")+2],k=/^[1-9]\d*$/.test(scale)&&BigInt(scale)<1n<<64n?scale:"!";
    const parts="u128::from(self.1)<<64|u128::from(self.0)";
    if(shape(row,"const @id:@name=@name(0,0);",a)){
      sigs.push("readonly "+n+": "+m.name);
      out.push(...notes(offset+end).map(indent),"    get "+n+"(): "+m.name+" { return { _0: 0n, _1: 0n } },");
    }else if(shape(row,"fn @id<@A,@B>(@lo:@A,@hi:@B)->@name where @A:@component,@B:@component,{@name(@lo.@get(),@hi.@get())}",a)){
      need(n==="new","pair constructor");
      distinct([a.lo,a.hi,a.get]);distinct([a.A,a.B,a.component,a.name]);
      const sig="<@A extends @component, @B extends @component>(@lo: @A, @hi: @B): @name";
      emit(sig,sig,["return { _0: @get(@lo), _1: @get(@hi) }"]);
    }else if(k!=="!"&&shape(row,"fn @id(&self)->@word{@word::new(self.0.wrapping_mul("+k+").wrapping_add(self.1))}",a)){
      one("@word","@word.new("+mul(0,"self._1",k)+")");
    }else if(shape(row,"fn @id(&self)->(@word,@word){(@word::new(self.0),@word::new(self.1))}",a)){
      one("[@word, @word]","[@word.new(self._0), @word.new(self._1)]");
    }else if(k!=="!"&&shape(row,`fn @id(self,@other:@name)->@name{@name(
      self.0.wrapping_mul(${k}).wrapping_add(@other.0),self.1.wrapping_mul(${k}).wrapping_add(@other.1),)}`,a)){
      distinct([a.other,"u64",a.name,"self"]);
      pair(["return @name.new(","    "+mul(0,"@other._0",k)+",","    "+mul(1,"@other._1",k)+")"]);
    }else if(shape(row,"fn @id(self)->u128{"+parts+"}",a)){
      one("u128",wide("self"));
    }else if(shape(row,`fn @id(self,@other:@name)->@name{
      let @a=${parts};let @b=${parts.replaceAll("self","@other")};
      let @c=@a.wrapping_add(@b);@name(@c as u64,(@c>>64)as u64)}`,a)){
      distinct([a.a,a.b,a.c,a.other,"u64","u128",a.name,"self"]);
      pair(["const @a = "+wide("self"),"const @b = "+wide("@other"),
        "const @c = new u128(@a).wrapping_add(@b)","return @name.new(u64.cast(@c), u64.cast(@c >> 64n))"]);
    }else if(shape(row,'fn @id(&self)->String{format!("{:x}{:x}",self.0,self.1)}',a)){
      one("string",'format("{:x}{:x}", self._0, self._1)');
    }else if(shape(row,`fn @id(&self)->[u8;16]{
      let mut @result=[0u8;16];
      let @first:&mut[u8;8]=(&mut @result[0..8]).try_into().unwrap();*@first=self.0.to_le_bytes();
      let @second:&mut[u8;8]=(&mut @result[8..16]).try_into().unwrap();*@second=self.1.to_le_bytes();@result}`,a)){
      distinct([a.first,a.second,a.result,"u64","Bytes","self"]);
      m.to=n;
      emit("(self: @name): Bytes","(self): Bytes",["const @result = Bytes.zero(16n)",
        "const @first = @result.slice(0n, 8n).try_into_mut().unwrap()","@first.set(u64.to_le_bytes(self._0))",
        "const @second = @result.slice(8n, 16n).try_into_mut().unwrap()","@second.set(u64.to_le_bytes(self._1))","return @result"]);
    }else if(shape(row,`fn @id(@bytes:[u8;16])->@name{@name(
      u64::from_le_bytes(@bytes[0..8].try_into().unwrap()),u64::from_le_bytes(@bytes[8..16].try_into().unwrap()),)}`,a)){
      distinct([a.bytes,a.name,"u64"]);
      m.from=n;
      const sig="(@bytes: Bytes): @name";
      emit(sig,sig,["@bytes.exact(16n)","return @name.new(",
        "    u64.from_le_bytes(@bytes.slice(0n, 8n).try_into().unwrap()),",
        "    u64.from_le_bytes(@bytes.slice(8n, 16n).try_into().unwrap()))"]);
    }else throw SyntaxError("unsupported word pair operation "+n);
    i=end;
  }
  need(seen.has("new")&&m.from&&m.to,"pair constructor and byte methods");
  out[out.length-1]=out.at(-1)!.slice(0,-1);
  return [...out,"})"];
}
