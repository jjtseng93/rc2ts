import type {Row} from "./item-syntax";
import {groupEnd} from "./rust";

// Read a balanced token group from an implementation without reparsing
// string literals or comments. Each accepted branch must consume its input.
export class MethodSyntax{
  private offset=0;
  constructor(readonly row:Row){}
  peek(){return this.row[this.offset];}
  take(){
    const t=this.row[this.offset++];
    if(t===undefined)throw SyntaxError("incomplete method expression");
    return t;
  }
  accept(...tokens:string[]){
    if(!tokens.every((t,i)=>this.row[this.offset+i]===t))return false;
    this.offset+=tokens.length;
    return true;
  }
  need(...tokens:string[]){
    if(!this.accept(...tokens))throw SyntaxError("expected "+tokens.join(" ")+", found "+this.peek());
  }
  group(open:string){
    if(this.peek()!==open)throw SyntaxError("expected "+open);
    const from=this.offset;
    this.offset=groupEnd(this.row,from);
    return this.row.slice(from+1,this.offset-1);
  }
  rest(){return this.row.slice(this.offset);}
  done(){
    if(this.offset!==this.row.length)throw SyntaxError("unexpected token "+this.peek());
  }
}
