import {close,parts,type Row} from "./item-syntax";
import {recordFields,pathAt,type Field} from "./record-fields";
import {inside} from "./choice-head";
import {need} from "./traversal-model";

export class FieldTypes{
    readonly types=new Set<string>();
    constructor(readonly lifetime:string,readonly slots?:BorrowSlots){}
    lower(row:Row):string{
        if(row[0]==="&"){
            need(row[1]==="'"&&row[2]===this.lifetime,"borrowed record lifetime");
            return this.lower(row.slice(3));
        }
        if(row[0]==="'"){
            need(row.length===2&&row[1]===this.lifetime,"record lifetime");
            return row[1];
        }
        if(row[0]==="(")return "["+parts(inside(row,"(")).map(t=>this.lower(t)).join(", ")+"]";
        const {path,end}=pathAt(row);
        const name=path.join("::");
        this.types.add(name);
        const ts=path.slice(Number(path[0]==="super")).join(".");
        if(end===row.length)return ts;
        need(row[end]==="<"&&close(row,end)===row.length-1,"unhandled generic field "+name);
        const args=parts(row.slice(end+1,-1)).map(t=>this.lower(t));
        if(ts==="RefCell"&&this.slots){
            need(args.length===1,"expected a cell payload type");
            return this.slots.bind(args[0])+"<"+args[0]+">";
        }
        return ts+"<"+args.join(", ")+">";
    }
    model(name:string,body:Row,notes?:(level:number,...ts:string[])=>string){
        const fields=recordFields(inside(body));
        const rows=Array.from(fields,([key,field])=>{
            need(!field.initial,"unexpected field default");
            return (notes?.(4,key)??"")+"    "+key+": "+this.lower(field.type)+",";
        });
        return {fields,ts:"export interface "+name+"<"+this.lifetime+"> {\n"+rows.join("\n")+"\n}"};
    }
}

export function recordInit(body:Row,fields:Map<string,Field>,named:Set<string>,emit:(field:Field,value:Row)=>string){
    const left=new Map(fields);
    const rows=parts(inside(body)).map(row=>{
        const field=left.get(row[0]);
        need(field&&left.delete(row[0]),"unexpected initializer "+row[0]);
        if(row.length===1){
            need(named.has(field.name),"unbound field shorthand "+field.name);
            return field.name+",";
        }
        need(row[1]===":","expected field initializer");
        return field.name+": "+emit(field,row.slice(2))+",";
    });
    need(left.size===0,"missing record field");
    return rows.map(s=>"            "+s).join("\n");
}

// A separate slot per storage constructor avoids merging Array, map and
// trait-object payloads in Bun. RefCell owns the borrow count. Both kinds
// of view must still reject access after their guard was released.
export class BorrowSlots{
    private slots=new Map<string,string>();
    bind(inner:string){
        const key=inner.split("<")[0];
        if(!this.slots.has(key))this.slots.set(key,"RefCell"+key.replaceAll(".","_"));
        return this.slots.get(key)!;
    }
    get names(){return [...this.slots.values()];}
    emit(){
        return this.names.map(slot=>`
export class ${slot}<T>{
    private constructor(private data:T){}
    private readonly flag=new RefCell(null);
    static new<T>(value:T){return new ${slot}(value);}
    borrow(){return new ${slot}View(this.data,this.flag.borrow());}
    borrow_mut(){return new ${slot}View(this.data,this.flag.borrow_mut());}
}
class ${slot}View<T>{
    constructor(private data:T,private guard:Disposable & {readonly value:null}){}
    get value(){void this.guard.value;return this.data;}
    [Symbol.dispose](){this.guard[Symbol.dispose]();}
}
`).join("");
    }
}
