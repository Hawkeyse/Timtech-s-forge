# Running TimTech on Oracle Cloud Always Free

Oracle's free tier is the only one that gives you what this platform actually
needs — a root VM, a real disk that survives a restart, and the freedom to
listen on 26000-26999 — for nothing, indefinitely. `deploy/provision.sh` knows
about it and handles the host side automatically. The parts below can only be
done from the console, and the box is unreachable until they are.

## 1. Shape: 2 OCPU, 12 GB — not 4 and 24

Every guide older than mid-2026 tells you to ask for 4 OCPUs and 24 GB of RAM.
Do not. Oracle halved the Always Free Ampere allowance to **2 OCPU / 12 GB** on
15 June 2026, and from 18 August 2026 began terminating instances still sitting
above the new ceiling. Ask for more than 2/12 and you are building on something
Oracle has already said it will delete.

2 OCPU and 12 GB is still six times the 2 GB the README asks for, so this costs
you nothing in practice.

    Shape            VM.Standard.A1.Flex   (Ampere, ARM)
    OCPUs            2
    Memory           12 GB
    Boot volume      100-200 GB   (200 GB is the free ceiling across all volumes)
    Image            Canonical Ubuntu 24.04

## 2. Expect to fight for capacity

`Out of host capacity` on the A1 shape is normal, not a mistake you made. It is
worst in the busy regions (Frankfurt, London, Ashburn, Phoenix). Two things
help, and only one of them is available after signup:

- **Pick a quieter home region when you create the account.** The home region
  is fixed permanently at signup and cannot be changed afterwards, so this is a
  decision you get to make exactly once. For Ghana, Johannesburg and Madrid are
  both closer than the US regions and less contended than Frankfurt.
- **Retry.** Capacity is released continuously. Ask for a smaller boot volume
  while you are trying — it is one less constraint to satisfy.

## 3. Upgrade to Pay-As-You-Go

Counterintuitive, but do it. A PAYG account keeps every Always Free resource
free — you are not charged as long as you stay inside the limits — and it
exempts you from the idle-reclamation policy that reclaims underused Always
Free instances. A bot host that goes quiet at 3am is exactly the profile that
policy targets.

It also removes the A1 capacity restrictions that apply to trial accounts.

## 4. Open the VCN security list

**This is the step people miss.** Oracle firewalls the instance twice: once on
the box, once at the virtual network. `provision.sh` deals with the first. The
second is console-only, and until it is done the machine answers on port 22 and
nothing else, no matter how healthy the provisioning output looked.

    Networking -> Virtual Cloud Networks -> <your VCN> -> Security Lists
      -> Default Security List for <your VCN> -> Add Ingress Rules

Add three rules, all with **Stateless: No**, **Source CIDR: 0.0.0.0/0**,
**IP Protocol: TCP**:

| Destination port range | What it is |
| --- | --- |
| `80` | HTTP, and the ACME challenge certbot needs |
| `443` | HTTPS |
| `26000-26999` | the range `PORT_RANGE_START`/`PORT_RANGE_END` draws each bot's `SERVER_PORT` from |

If you narrow the port range in `.env`, narrow it here too. The two have to
agree or bots get handed ports the network drops.

## 5. It is ARM, and your customers' bots might not be

The free Ampere shape is `aarch64`. TimTech itself is fine — `better-sqlite3`
compiles against the toolchain `provision.sh` installs — but this box exists to
run *other people's* code, and any bot pulling an npm or pip dependency that
ships x86-only prebuilt binaries will fail at deploy time with a confusing
error. `provision.sh` prints a warning when it detects ARM.

Two options: say so plainly on the signup page, or run the platform on the
x86 Always Free shape instead (2x AMD micro VMs, 1 GB RAM each) — which is
almost certainly too small for hosting bots, so the honest answer is usually
the warning.

## 6. Then the normal install

    scp -r . ubuntu@YOUR_IP:/tmp/timtech
    ssh ubuntu@YOUR_IP 'sudo mv /tmp/timtech /opt/timtech && sudo bash /opt/timtech/deploy/provision.sh'

Oracle's Ubuntu images log you in as `ubuntu`, not `root`, so the copy lands in
`/tmp` first. From there it is the same as any other VPS: point a domain at the
IP, set `PUBLIC_URL` and `PUBLIC_HOST`, run certbot.

## Two things to know before you take money on this

**Cloudflare will not cover the bot ports.** If you put Cloudflare's proxy in
front of the domain it only handles the standard HTTP/HTTPS ports. Traffic to
26000-26999 has to reach the instance directly, so those hostnames must be
grey-clouded (DNS-only) or the bots are unreachable.

**Free and "customers are paying me for 24/7 uptime" are in tension.** Oracle
halved the free tier in June 2026 with no announcement — no blog post, no
email until instances were already scheduled for termination. They can do it
again. This is a fine place to launch and prove the product; before you are
taking real money from real people, a EUR 4/month Hetzner box removes an
entire category of risk you cannot otherwise control.
