import { Session, bool } from "../../../src/interface";

export function unstable_options(self: Session): bool {
    return self.opts.unstable_opts.unstable_options;
}

export function overflow_checks(self: Session): bool {
    return self.opts.cg.overflow_checks ?? self.opts.debug_assertions;
}

export function ub_checks(self: Session): bool {
    return self.opts.unstable_opts.ub_checks ?? self.opts.debug_assertions;
}

export function contract_checks(self: Session): bool {
    return self.opts.unstable_opts.contract_checks ?? false;
}
