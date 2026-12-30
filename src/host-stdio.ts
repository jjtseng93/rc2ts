// An already bound format_args value supplies literal and formatted pieces
// in order. A generator can borrow a slot and render it only when reached.
import {$writeAll} from "./std-write";
export {print,eprint} from "./std-write";

export declare namespace fmt {
    type Arguments=string|Generator<string,void,unknown>;
}
class Written {
    constructor(private readonly failed:boolean){}
    is_err(){return this.failed;}
}
export interface Write {
    write_fmt(value:fmt.Arguments):Written;
}
class StandardStream implements Write {
    constructor(private readonly fd:number){}
    private emit(text:string){
        try{$writeAll(this.fd,text);return true;}
        catch{return false;}
    }
    write_fmt(value:fmt.Arguments){
        if(typeof value==="string")return new Written(!this.emit(value));
        // Advance outside the catch boundary. A panic in a formatter
        // must escape, while a failed write closes the generator early.
        for(;;){
            const part=value.next();
            if(part.done)return new Written(false);
            if(!this.emit(part.value)){
                const []=value; // IteratorClose without formatting another argument.
                return new Written(true);
            }
        }
    }
}
const output=new StandardStream(1),errors=new StandardStream(2);
export const io={stdout:()=>output,stderr:()=>errors};
