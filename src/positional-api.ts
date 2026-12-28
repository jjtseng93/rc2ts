// Keep the matcher for each borrow and result type separate. This lets
// Bun specialize the callbacks without putting enum behavior in the host.
import type {Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

export function positionalApi(a:Capture,path:string,span:string){
  const value=(name:string)=>`function ${name}<T,U,V>(self:@Substitution,
    ordinal: Constructors["@Ordinal"],a:(n:u8,pos:Pos)=>T,
    name: Constructors["@Name"],b:(n:str,pos:Pos)=>U,
    escape: Constructors["@Escape"],c:(pos:Pos)=>V):T|U|V {
    if(ordinal!==self.factories.@Ordinal || name!==self.factories.@Name || escape!==self.factories.@Escape)throw Error("unexpected pattern");
    let value=self.data;
    switch(value.kind){
        case 0:return a(value.ordinal,value.pos);
        case 1:return b(value.name,value.pos);
        case 2:return c(value.pos);
    }
}
`;
  const position=(name:string)=>`function ${name}<T,U,V>(self:@Substitution,
    ordinal: 0,a:(n:u8,pos:Pos)=>T,
    name: 1,b:(n:str,pos:Pos)=>U,
    escape: 2,c:(pos:Pos)=>V):T|U|V {
    let value=self.data;
    switch(value.kind){
        case ordinal:return a(value.ordinal,value.pos);
        case name:return b(value.name,value.pos);
        case escape:return c(value.pos);
    }
}
`;
  return substitute(`import { type bool, type usize, type u8, type Option, type Result } from "$rc2ts/compat";
import { Utf8View as str, ScalarChar as char } from "$rc2ts/flow";
import { InnerSpan } from ${JSON.stringify(span)};
import type {@Substitution, @Substitutions} from ${JSON.stringify(path)};
export { str, char, InnerSpan, type bool, type usize, type u8, type Option, type Result };
export { Some, None, Ok, Err } from "$rc2ts/compat";
export type String = string;
type Pos = [usize,usize];
type Input = {@Ordinal: [u8,Pos], @Name:[str,Pos], @Escape:Pos};

export type Variant<T extends Input> = VariantValue<
     {kind:0, ordinal:T["@Ordinal"][0], pos:T["@Ordinal"][1]} |
     {kind:1, name:T["@Name"][0], pos:T["@Name"][1]} |
     {kind:2, pos:T["@Escape"]}>;
class VariantValue<T extends {kind:0,ordinal:u8,pos:Pos}|{kind:1,name:str,pos:Pos}|{kind:2,pos:Pos}> {
    constructor(private readonly display:Display,private readonly methods:Methods,readonly factories:Constructors, readonly data:T){}
    to_string(): String{return this.display.to_string(this);}
    @position(): InnerSpan{return this.methods.@position(this);}
    @set_position(start:usize,end:usize){this.methods.@set_position(this,start,end);}
    @translate(): Result<String,Option<String>>{return this.methods.@translate(this);}
}
interface Display {
    to_string(self:@Substitution): String;
}
interface Methods {
    @position(self:@Substitution): InnerSpan;
    @set_position(self:@Substitution,start:usize,end:usize):void;
    @translate(self:@Substitution): Result<String,Option<String>>;
}
interface Constructors {
    @Ordinal(ordinal:u8,pos:Pos):@Substitution;
    @Name(name:str,pos:Pos):@Substitution;
    @Escape(pos:Pos):@Substitution;
}

function create(display:Display,methods:Methods):Constructors{
    const constructors:Constructors={
        @Ordinal(ordinal,pos):@Substitution{return new VariantValue(display,methods,constructors,{kind:0,ordinal,pos});},
        @Name(name,pos):@Substitution{return new VariantValue(display,methods,constructors,{kind:1,name,pos});},
        @Escape(pos):@Substitution{return new VariantValue(display,methods,constructors,{kind:2,pos});},
    };
    return constructors;
}
export const Self:{@Ordinal:0;@Name:1;@Escape:2} = {@Ordinal:0,@Name:1,@Escape:2};
${value("to_string")}${value("translate")}${position("position")}${position("position_mut")}export const match={str:to_string,result:translate,pos:position,pos_mut:position_mut};
export function format(pattern:string, n:u8|str){
    let value=typeof n==="number"?String(n):n.to_string();
    return pattern.replace(/\\{[a-zA-Z_][a-zA-Z0-9_]*\\}/,value).replace("{}",value).replace("{{","{").replace("}}","}");
}
export interface Iterator {
    next():Option<@Substitution>;
    size_hint():[usize,Option<usize>];
}
interface IterMethods {
    next(self:@Substitutions):Option<@Substitution>;
    size_hint(self:@Substitutions):[usize,Option<usize>];
}
class ShellIter implements @Substitutions {
    constructor(private readonly methods:IterMethods,public @src:str,public @offset:usize){}
    next(){return this.methods.next(this);}
    size_hint(){return this.methods.size_hint(this);}
}
function Iterator(methods:IterMethods){
    return (init:{@src:str,@offset:usize}):@Substitutions=>new ShellIter(methods,init.@src,init.@offset);
}

export const impl={
    ToString(display:Display,init:(d:Display)=>Constructors){return init(display);},
    @Substitution(methods:Methods){return (display:Display)=>create(display,methods);},
    Iterator
};

export type pair<A,B> = {sub:A,tail:B};
export function pair<A,B>(sub:A,tail:B):pair<A,B>{return {sub,tail};}
`,a).replaceAll("$rc2ts","@rc2ts");
}
