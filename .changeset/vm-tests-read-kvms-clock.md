---
---

The desktop VM tests read time from KVM's clock, which doesn't wrap when the runner stalls the VM.
