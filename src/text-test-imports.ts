// External predicates in a cfg(test) suite are supplied by the test
// harness. A production entry point neither imports nor calls them.
import {readDirective,type Directives} from "./use";
import type {Groups} from "./source-groups";
import {ident,type Row} from "./source-items";
import type {Ref} from "./record-schema";
import {orderedNumber} from "./ordered-slices";

export class TestInputs {
  readonly imports=new Map<string,string>();
  readonly signatures=new Map<string,string>();
  read(g:Groups,row:Row,i:number){
    const end=row.indexOf(";",i);
    if(end<0)throw SyntaxError("expected ; after test import");
    const uses:Directives={uses:[],modules:[]};
    readDirective(g.flat(row.slice(i,end+1)),0,uses);
    for(const use of uses.uses){
      const name=ident(use.local);
      if(use.glob||use.path[0]!=="crate"||this.imports.has(name))throw SyntaxError("unsupported test import "+name);
      this.imports.set(name,use.path.join("::"));
    }
    return end+1;
  }
  predicate(name:string,args:Ref[]){
    const params=args.map((arg,i)=>{
      if((arg.name!=="Vec"&&arg.name!=="[]")||!(orderedNumber(arg.args[0].name)||arg.args[0].name==="number"))
        throw SyntaxError("expected numeric array argument to test predicate "+name);
      return "a"+i+": readonly number[]";
    });
    const signature=name+": ("+params.join(", ")+") => boolean";
    const other=this.signatures.get(name);
    if(other&&other!==signature)throw SyntaxError("inconsistent test predicate "+name);
    this.signatures.set(name,signature);
  }
  header(group:string){
    const args:Row=[],paths:Row=[];
    for(const [name,path] of this.imports){
      const signature=this.signatures.get(name);
      if(signature){
        args.push(signature);
        paths.push(path);
      }
    }
    return "// Test inputs from "+paths.join(", ")+"\nexport function "+group+"("+args.join(", ")+")";
  }
}
