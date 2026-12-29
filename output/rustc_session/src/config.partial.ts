import * as s from "../../../src/session";

export enum OptLevel { No, Less, More, Aggressive, Size, SizeMin }

function parse_opt_level(early_dcx: s.EarlyDiagCtxt, matches: s.Matches, cg: s.CodegenOptions): OptLevel {
    let max_o = matches.opt_positions("O").max();
    let max_c = matches.opt_strs_pos("C").flat_map((i, s) => {
        if ("opt-level" === s.split('=')[0]) return i;
        return null;
    }).max();
    if (max_o > max_c) {
        return OptLevel.Aggressive;
    } else {
        switch (cg.opt_level) {
            case "0": return OptLevel.No;
            case "1": return OptLevel.Less;
            case "2": return OptLevel.More;
            case "3": return OptLevel.Aggressive;
            case "s": return OptLevel.Size;
            case "z": return OptLevel.SizeMin;
            default: return early_dcx.early_fatal("optimization level needs to be between 0-3, s or z (instead was `{arg}`)".replace("{arg}", cg.opt_level));
        }
    }
}

export const opt_levels = ["0", "1", "2", "3", "s", "z"];


export function build_session_options(early_dcx: s.EarlyDiagCtxt, matches: s.Matches, has_input: boolean) {
    const edition = s.parse_crate_edition(early_dcx, matches, has_input);
    const crate_name = matches.opt_str("crate-name");
    const unstable_opts = new s.UnstableOptions();
    const output_types = parse_output_types(early_dcx, unstable_opts, matches);
    const cg = s.CodegenOptions.build(early_dcx, matches);
    const opt_level = parse_opt_level(early_dcx, matches, cg);
    const debug_assertions = cg.debug_assertions ?? (opt_level === OptLevel.No);
    return { optimize:opt_level, output_types, unstable_opts, cg, crate_name, debug_assertions, edition };
}

export function parse_output_types(early_dcx: s.EarlyDiagCtxt, unstable_opts: s.UnstableOptions, matches: s.Matches): s.OutputTypes {
    const output_types = new s.OutputTypes();
    if (!unstable_opts.parse_crate_root_only) {
        for (const list of matches.opt_strs("emit")) {
            for (const arg of String(list).split(',')) {
                const [shorthand, path] = split_out_file_name(arg);
                if (path === "") early_dcx.early_fatal("missing output path");
                const output_type = s.from_shorthand(shorthand);
                if (!output_type) early_dcx.early_fatal("unknown emission type: `{shorthand}` - expected one of: {display}".replace("{shorthand}", shorthand).replace("{display}", s.shorthands_display()));
                if (output_type === s.OutputType.ThinLinkBitcode.shorthand && !unstable_opts.unstable_options) {
                    early_dcx.early_fatal(s.OutputType.ThinLinkBitcode.shorthand + " requested but -Zunstable-options not specified");
                }
                output_types.insert(output_type, path);
            }
        }
    }
    if (output_types.is_empty()) {
        output_types.insert(s.OutputType.Exe.shorthand, undefined);
    }
    return output_types;
}

export function split_out_file_name(arg: string): [string, s.OutFileName] {
    const [kind, path] = s.split_once(arg, '=');
    if (path === undefined) return [arg, undefined];
    if (path === "-") return [kind, s.OutFileName.Stdout];
    return [kind, s.OutFileName.Real(path)];
}
