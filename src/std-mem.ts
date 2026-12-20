function $mem(layouts:Record<string,number[]>,offsets:Record<string,Record<string,number>>) {
    return {mem:{
        size_of(type:string){ return layouts[type][0]; },
        align_of(type:string){ return layouts[type][1]; },
        offset_of(type:string,key:string){ return offsets[type][key]; }
    }};
}
export {};
