"use client";

import { ArrowRight, Building2, CarTaxiFront, CheckCircle2, ChevronDown, Info, Languages, Lock, Mail, MapPin, Phone, ShieldCheck, Sparkles, Tag, Ticket, User, Users, TriangleAlert, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LoginForm } from "@/components/auth/login-form";
import { cleanMobile } from "@/lib/utils/phone";
import { LocationField } from "@/components/booking/location-field";
import { SectionCard } from "@/components/booking/section-card";
import {
  GENDERS,
  GENDER_LABEL,
  buildQuote,
  couponDiscount,
  describeMinutes,
  formatINR,
  normaliseCode,
  type Addon,
  type BookingTripType,
  type Coupon,
  type Gender,
  type PricingRules,
  type PayMode,
} from "@/lib/booking/config";
import { openCheckout, postJson, verifyPayment, type PayOrder } from "@/lib/payments/checkout-client";
import { ui } from "@/components/ui/styles";
import { cn } from "@/lib/utils/cn";
import type { ListOffer } from "@/lib/booking/fleet";
import type { AirportExtra } from "@/lib/booking/transfers";
import type { FareBreakup } from "@/lib/booking/outstation";
import { surchargeTotal, type Surcharge } from "@/lib/booking/surcharges";

/** "Distance 51 km x ₹14/km"; for a round trip it also says how the billed km came about. */
function distanceLabel(b: FareBreakup): string {
  // one-way: the customer sees no km count on this line (the return charge is folded into it too)
  if (b.tripType !== "round_trip") return "Distance charges";
  const rate = `₹${b.ratePerKm}/km`;
  if (b.billedKm > b.km * 2) return `${b.billedKm} km (${b.days} ${b.days === 1 ? "day" : "days"} x ${b.minKmPerDay} km minimum) x ${rate}`;
  return `${b.billedKm} km (${b.km} km each way) x ${rate}`;
}

type Props = {
  /** The cab's "% off" offer, shown in rupees above the fare break-up (already reflected in the fare). */
  offer?: ListOffer | null;
  /** Airport transfers longer than the included km: the lines the base fare is made of. */
  airportExtra?: AirportExtra;
  routeId: string;
  /** Hourly rentals: the city. Outstation: the pickup place. */
  from: string;
  /** Outstation: the drop place. */
  to: string;
  airport: string;
  /** Hourly rentals: the package name. */
  pkg: string;
  /** Outstation: extra stops chosen in the search. */
  stops: string[];
  /** Price of one extra stop, in paise. */
  stopCharge: number;
  /** The customer's address typed in the airport search. */
  prefillAddress: string;
  /** Shows the optional "Add GST details" box. */
  gstEnabled: boolean;
  /** Flat service fee in paise (0 = none) and its name. */
  serviceFee: number;
  serviceFeeLabel: string;
  /** Coupon & Offers card on or off. */
  showCoupons: boolean;
  /** Suggest addresses while typing. */
  suggestions: boolean;
  /** The owner's own places, suggested when the online lookup has nothing or is down. */
  places: string[];
  /** False for a guest: the email-code login opens when they pay. */
  loggedIn: boolean;
  vehicle: string;
  tripType: BookingTripType;
  date: string;
  time: string;
  returnDate: string;
  passengers: number;
  bags: number;
  baseFare: number;
  /** Fare worked out from the distance: its lines are listed under Base Fare. */
  distanceBreakup?: FareBreakup;
  /** Driver allowance already inside the base fare (paise), per day and for the days of the trip. */
  allowance?: { perDay: number; days: number; total: number };
  /** Night and peak-time charges already inside the base fare. */
  surcharges?: Surcharge[];
  rules: PricingRules & { balanceCutoffHours: number };
  addons: Addon[];
  coupons: Coupon[];
  /** Titles of the things the fare already includes, listed as "Included" in the fare break up. */
  defaultEmail: string;
  /** From the signed-in customer's profile. */
  defaultName: string;
  defaultPhone: string;
  loginPath: string;
  /** Server-rendered trip, cab, inclusions and cancellation cards shown above the traveller form. */
  children: ReactNode;
};

export function ReviewForm(props: Props) {
  const router = useRouter();
  const [name, setName] = useState(props.defaultName);
  const [gender, setGender] = useState<Gender>("male");
  const [phone, setPhone] = useState(props.defaultPhone);
  const [email, setEmail] = useState(props.defaultEmail);
  const airportPickup = props.tripType === "airport_pickup";
  const airportDrop = props.tripType === "airport_drop";
  const hourly = props.tripType === "hourly";
  // outstation priced by distance: the places typed in the search are a good start for the exact pickup and drop address
  const typedPlaces = !hourly && !airportPickup && !airportDrop && !props.routeId;
  const [pickupAddress, setPickupAddress] = useState(airportPickup ? props.airport : airportDrop ? props.prefillAddress : typedPlaces ? props.from : "");
  const [dropAddress, setDropAddress] = useState(airportPickup ? props.prefillAddress : airportDrop ? props.airport : typedPlaces ? props.to : "");
  const [wantGst, setWantGst] = useState(false);
  const [gstCompany, setGstCompany] = useState("");
  const [gstin, setGstin] = useState("");
  const [authed, setAuthed] = useState(props.loggedIn);
  const [loginOpen, setLoginOpen] = useState(false);
  const [addonLabels, setAddonLabels] = useState<string[]>([]);
  const insurance = false; // optional trip protection was removed
  const [couponCode, setCouponCode] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [couponError, setCouponError] = useState("");
  const [payMode, setPayMode] = useState<PayMode>("part");
  // open from the start: the customer sees what the price is made of
  const [showBreakup, setShowBreakup] = useState(true);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingBooking, setPendingBooking] = useState("");
  const [toastKey, setToastKey] = useState(0);

  /** Show a problem as a toast at the top of the screen, where the customer is looking. */
  const fail = (message: string, fieldId?: string) => {
    setError(message);
    setToastKey((key) => key + 1);
    // take the customer to the field that needs fixing
    if (fieldId) {
      const field = document.getElementById(fieldId);
      field?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => field?.focus({ preventScroll: true }), 350);
    }
  };

  // the toast closes by itself; a new problem (even the same text) restarts the timer
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 7000);
    return () => window.clearTimeout(timer);
  }, [error, toastKey]);

  const bestSaving = Math.max(0, ...props.coupons.map((item) => couponDiscount(item, props.baseFare)));
  const coupon = props.coupons.find((item) => normaliseCode(item.code) === couponCode) ?? null;
  const stopsTotal = props.stops.length * props.stopCharge;
  const addonsTotal =
    props.addons.filter((addon) => addonLabels.includes(addon.label)).reduce((sum, addon) => sum + Math.round(addon.rupees * 100), 0) + stopsTotal;
  const discount = coupon ? couponDiscount(coupon, props.baseFare) : 0;

  // display only: the server recomputes the price from its own fare table, add-ons and coupons
  const quoteFor = (mode: PayMode) =>
    buildQuote({ baseFare: props.baseFare, addons: addonsTotal, discount, serviceFee: props.serviceFee, withInsurance: insurance, payMode: mode }, props.rules);
  const part = quoteFor("part");
  const full = quoteFor("full");
  const quote = payMode === "full" ? full : part;

  // like MakeMyTrip, the driver allowance (already inside the fare) is listed under Taxes & Fees, not under Base Fare
  const driverCharges = props.allowance?.total ?? 0;
  // the one-way toll too: Base Fare is the km charge alone, the same figure the cab list shows
  const tollCharges = props.distanceBreakup?.toll ?? 0;
  const timeCharges = surchargeTotal(props.surcharges);
  const baseShown = quote.baseFare - driverCharges - tollCharges - timeCharges;
  // a heading row of the break-up, and the smaller rows under it
  const mainRow = (label: string, value: string, tone = "") => (
    <div className="flex items-baseline justify-between gap-3 text-base font-bold text-[#0f1b2d]">
      <dt>{label}</dt>
      <dd className={cn("shrink-0 tabular-nums", tone)}>{value}</dd>
    </div>
  );
  const subRow = (label: string, value: string, note = "") => (
    <div className="flex items-baseline justify-between gap-3 pl-5 text-sm text-[#6b7480]">
      <dt className="min-w-0">
        {label}
        {note ? <span className="text-xs"> ({note})</span> : null}
      </dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
  const divider = "grid gap-2 border-t border-[#dde3ec] pt-3.5";

  const breakupLines = (
    <>
      {props.offer ? (
        <p className="flex flex-wrap items-center gap-x-2 rounded-lg bg-[#e6f6ec] px-3 py-2 text-sm font-semibold text-[#0f8a4b]">
          You save {formatINR(props.offer.saved)} ({props.offer.percent}% off)
          <s className="font-normal text-[#5b6778]">{formatINR(props.offer.was)}</s>
        </p>
      ) : null}
      <dl className="grid gap-3.5 rounded-2xl bg-[#f3f5f8] p-4 sm:p-5">
        <div className="grid gap-2">
          {mainRow("Base Fare", formatINR(baseShown))}
          {!props.distanceBreakup && !props.airportExtra ? subRow("Cab charges", formatINR(baseShown)) : null}
          {props.distanceBreakup ? (
            <>
              {subRow(distanceLabel(props.distanceBreakup), formatINR(props.distanceBreakup.kmCharge + props.distanceBreakup.returnCharge))}
              {props.distanceBreakup.minFareTopUp > 0 ? subRow("Minimum fare for this vehicle", `+${formatINR(props.distanceBreakup.minFareTopUp)}`) : null}
            </>
          ) : null}
          {props.airportExtra ? (
            <>
              {subRow(`Airport fare (up to ${props.airportExtra.includedKm} km)`, formatINR(props.airportExtra.base))}
              {subRow(`Extra ${props.airportExtra.extraKm} km x ₹${props.airportExtra.rate}/km`, formatINR(props.airportExtra.amount))}
            </>
          ) : null}
        </div>
        {quote.addons > 0 || quote.discount > 0 ? (
          <div className={divider}>
            {quote.addons > 0 ? mainRow(props.stops.length > 0 ? "Extra stops & special requests" : "Special requests", formatINR(quote.addons)) : null}
            {quote.discount > 0 ? mainRow(`Coupon discount${coupon ? ` (${coupon.code})` : ""}`, `-${formatINR(quote.discount)}`, "text-ok") : null}
          </div>
        ) : null}
        <div className={divider}>
          {mainRow("Taxes & Fees", formatINR(driverCharges + tollCharges + timeCharges + quote.gst + quote.serviceFee))}
          {(props.surcharges ?? []).map((item) => (
            <Fragment key={item.label}>{subRow(item.label, formatINR(item.amount))}</Fragment>
          ))}
          {tollCharges > 0 ? subRow("Toll charges", formatINR(tollCharges), "included") : null}
          {props.allowance ? subRow("Driver Charges", formatINR(driverCharges), `Driver food and stay${props.allowance.days > 1 ? `, ${props.allowance.days} days` : ""}`) : null}
          {subRow(`GST (${props.rules.gstPercent}%)`, formatINR(quote.gst))}
          {quote.serviceFee > 0 ? subRow(props.serviceFeeLabel || "Service Fee", formatINR(quote.serviceFee)) : null}
        </div>
        {quote.insurance > 0 ? <div className={divider}>{mainRow("Trip protection", formatINR(quote.insurance))}</div> : null}
        <div className={divider}>{mainRow("Total", formatINR(quote.total))}</div>
      </dl>
      {props.distanceBreakup ? (
        <p className="text-xs leading-relaxed text-muted">
          {props.distanceBreakup.tripType === "round_trip" ? "A round trip counts the distance both ways. " : ""}
          The fare is worked out from the road distance and the cab you choose.
        </p>
      ) : null}
    </>
  );

  const applyCoupon = async (rawCode: string) => {
    const code = normaliseCode(rawCode);
    if (!code) return;
    const found = props.coupons.find((item) => normaliseCode(item.code) === code);
    if (!found) return setCouponError("This coupon code is not valid.");
    if (couponDiscount(found, props.baseFare) <= 0) {
      return setCouponError(found.minFare > 0 ? `This coupon needs a fare of at least ₹${found.minFare.toLocaleString("en-IN")}.` : "This coupon does not apply to this trip.");
    }
    // the coupon's own rules (first booking only, usage limits) are checked on the server for a logged-in customer
    if (authed) {
      try {
        await postJson("/api/bookings/coupon", { code });
      } catch (e) {
        return setCouponError((e as Error).message);
      }
    }
    setCouponError("");
    setCouponCode(code);
    setCouponInput("");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return fail("Enter the traveller's full name.", "rv-name");
    if (!/^[6-9]\d{9}$/.test(phone)) return fail("Enter a valid 10-digit mobile number.", "rv-phone");
    if (pickupAddress.trim().length < 3) return fail("Enter your pickup location.", "rv-pickup");
    if ((airportPickup || airportDrop) && (airportPickup ? dropAddress : pickupAddress).trim().length < 3) {
      return fail(airportPickup ? "Enter your drop location." : "Enter your pickup location.", airportPickup ? "rv-drop" : "rv-pickup");
    }
    if (wantGst) {
      if (gstCompany.trim().length < 2) return fail("Enter the company name for the GST invoice.", "rv-gst-company");
      if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin.trim().toUpperCase())) return fail("Enter a valid 15-character GSTIN.", "rv-gstin");
    }
    if (!accepted) return fail("Please accept the Terms & Conditions to continue.");
    setError("");
    // a guest signs in with an email code first (MakeMyTrip asks you to log in at this step too)
    if (!authed) return setLoginOpen(true);
    void book();
  };

  const book = async () => {
    setBusy(true);
    setError("");
    setPendingBooking("");
    try {
      const order = await postJson<PayOrder>("/api/bookings", {
        routeId: props.routeId,
        vehicle: props.vehicle,
        tripType: props.tripType,
        from: props.from,
        to: props.to,
        airport: props.airport,
        pkg: props.pkg,
        stops: props.stops,
        date: props.date,
        time: props.time,
        returnDate: props.tripType === "round_trip" ? props.returnDate : undefined,
        passengers: props.passengers,
        bags: props.bags,
        pickupAddress,
        dropAddress: hourly ? "" : dropAddress,
        name,
        gender,
        phone,
        email,
        addons: addonLabels,
        couponCode: coupon ? coupon.code : "",
        gstCompany: wantGst ? gstCompany.trim() : "",
        gstin: wantGst ? gstin.trim().toUpperCase() : "",
        insurance,
        payMode,
        acceptTerms: accepted,
      });

      if (order.confirmed) {
        // 0% advance: the booking is confirmed already, there is nothing to pay online
        router.replace(`/bookings/${order.bookingId}?paid=1`);
        return;
      }

      const result = await openCheckout(order, { name, email, contact: `+91${phone}` });
      if (!result) {
        setPendingBooking(order.bookingId);
        fail("Payment was not completed. Your booking is saved, you can finish paying from My Bookings.");
        setBusy(false);
        return;
      }
      await verifyPayment(result);
      router.replace(`/bookings/${order.bookingId}?paid=1`);
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) {
        // the session expired: ask for the email code again, the form keeps everything typed so far
        setAuthed(false);
        setLoginOpen(true);
        setBusy(false);
        return;
      }
      fail(err.message);
      setBusy(false);
    }
  };

  const toggleAddon = (label: string) =>
    setAddonLabels((current) => (current.includes(label) ? current.filter((item) => item !== label) : [...current, label]));

  return (
    <>
    <form className={ui.reviewGrid} onSubmit={submit} noValidate>
      <div className={ui.stack}>
        {props.children}

        {props.addons.length > 0 ? (
          <SectionCard icon={<Sparkles aria-hidden="true" />} title="Special Requests">
            <div className="rv-addons">
              {props.addons.map((addon) => {
                const Icon = /language|speak/i.test(addon.label) ? Languages : /roof|carrier|luggage|bag/i.test(addon.label) ? CarTaxiFront : Sparkles;
                return (
                  <label key={addon.label} className="rv-addon">
                    <input type="checkbox" checked={addonLabels.includes(addon.label)} onChange={() => toggleAddon(addon.label)} />
                    <span className="rv-addon-icon">
                      <Icon aria-hidden="true" />
                    </span>
                    <span className="rv-addon-text">
                      <b>{addon.label}</b>
                      {addon.description ? <small>{addon.description}</small> : null}
                    </span>
                    <span className="rv-price-pill">+ {formatINR(Math.round(addon.rupees * 100))}</span>
                  </label>
                );
              })}
            </div>
          </SectionCard>
        ) : null}

        <SectionCard icon={<User aria-hidden="true" />} title="Traveller Details">
          <div className="rv-addr">
            <div className="field">
              <label htmlFor="rv-pickup" className="rv-sub">
                <MapPin aria-hidden="true" /> {airportPickup ? "Pickup (airport)" : "Pickup Details"}
              </label>
              <div className="field-control">
                <MapPin aria-hidden="true" />
                <LocationField
                  id="rv-pickup"
                  value={pickupAddress}
                  onChange={setPickupAddress}
                  placeholder="House / landmark, area"
                  maxLength={160}
                  suggest={props.suggestions}
                  places={props.places}
                  required
                />
              </div>
            </div>
            {hourly ? null : (
              <div className="field">
                <label htmlFor="rv-drop" className="rv-sub">
                  <MapPin aria-hidden="true" /> {airportDrop ? "Drop (airport)" : airportPickup ? "Drop Location" : "Drop Location"}{" "}
                  {!airportDrop && !airportPickup ? <span className="bk-opt">(Optional)</span> : null}
                </label>
                <div className="field-control">
                  <MapPin aria-hidden="true" />
                  <LocationField
                    id="rv-drop"
                    value={dropAddress}
                    onChange={setDropAddress}
                    placeholder="Where should we drop you?"
                    maxLength={120}
                    suggest={props.suggestions}
                    places={props.places}
                  />
                </div>
              </div>
            )}
          </div>
          <p className="rv-sub rv-sub--title">
            <Phone aria-hidden="true" /> Traveller Contact Details
          </p>
          <div className="rv-contact">
            <div className="field">
              <label htmlFor="rv-name">Full Name</label>
              <div className="field-control">
                <User aria-hidden="true" />
                <input id="rv-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter full name" autoComplete="name" maxLength={80} required />
              </div>
            </div>
            <div className="field">
              <label htmlFor="rv-gender">Gender</label>
              <div className="field-control">
                <Users aria-hidden="true" />
                <select id="rv-gender" value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
                  {GENDERS.map((value) => (
                    <option key={value} value={value}>
                      {GENDER_LABEL[value]}
                    </option>
                  ))}
                </select>
                <ChevronDown className="field-chevron" aria-hidden="true" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="rv-phone">Mobile Number</label>
              <div className="field-control">
                <Phone aria-hidden="true" />
                <span className="text-sm font-semibold text-muted">+91</span>
                <input
                  id="rv-phone"
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(cleanMobile(e.target.value))}
                  placeholder="Enter 10-digit number"
                  autoComplete="tel-national"
                  required
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="rv-email">
                Email ID <span className="bk-opt">(Ticket will be sent here)</span>
              </label>
              <div className="field-control">
                <Mail aria-hidden="true" />
                <input id="rv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter email address" autoComplete="email" maxLength={254} required />
              </div>
            </div>
          </div>
        </SectionCard>

        {props.gstEnabled ? (
        <section className={ui.card}>
          <label className={ui.check}>
            <input type="checkbox" checked={wantGst} onChange={(e) => setWantGst(e.target.checked)} />
            <span>
              <b>
                <Building2 aria-hidden="true" /> Add GST details (optional)
              </b>
              <small>Get a GST invoice in your company name.</small>
            </span>
          </label>
          {wantGst ? (
            <div className="form-grid mt-3.5">
              <div className="field">
                <label htmlFor="rv-gst-company">Company name</label>
                <div className="field-control">
                  <Building2 aria-hidden="true" />
                  <input id="rv-gst-company" value={gstCompany} onChange={(e) => setGstCompany(e.target.value)} maxLength={80} autoComplete="organization" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="rv-gstin">GSTIN</label>
                <div className="field-control">
                  <Building2 aria-hidden="true" />
                  <input id="rv-gstin" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 15))} placeholder="15-character GST number" maxLength={15} />
                </div>
              </div>
            </div>
          ) : null}
        </section>
        ) : null}

      </div>

      <aside className="grid content-start gap-5 min-[860px]:self-stretch">
        {props.showCoupons ? (
        <SectionCard icon={<Tag aria-hidden="true" />} title="Coupon & Offers">
          {props.coupons.length > 0 ? (
            <fieldset className="rv-coupons">
              <legend className="sr-only">Available coupons</legend>
              {props.coupons.map((item) => {
                const code = normaliseCode(item.code);
                const off = couponDiscount(item, props.baseFare);
                const selected = couponCode === code;
                const recommended = off > 0 && off === bestSaving && props.coupons.filter((c) => couponDiscount(c, props.baseFare) === bestSaving).length === 1 && props.coupons.length > 1;
                return (
                  <label key={code} className={cn("rv-coupon", selected && "is-selected", off <= 0 && "is-off")}>
                    <input
                      type="radio"
                      name="coupon"
                      checked={selected}
                      onChange={() => applyCoupon(code)}
                      onClick={() => {
                        if (selected) setCouponCode("");
                      }}
                      disabled={off <= 0}
                    />
                    <span className="rv-coupon-body">
                      <span className="rv-coupon-top">
                        <b className="rv-code">{code}</b>
                        {recommended ? (
                          <em className="mmt-badge">
                            <CheckCircle2 aria-hidden="true" /> Recommended
                          </em>
                        ) : null}
                      </span>
                      <small>{item.description}</small>
                      {off <= 0 && item.minFare > 0 ? <small className="rv-warn">Valid on fares of ₹{item.minFare.toLocaleString("en-IN")} or more</small> : null}
                    </span>
                    {off > 0 ? <b className="rv-save">Save {formatINR(off)}</b> : null}
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          <div className="rv-coupon-input">
            <div className="rv-coupon-field">
              <Ticket aria-hidden="true" />
              <input
                value={couponInput}
                onChange={(e) => {
                  setCouponInput(e.target.value.slice(0, 20));
                  setCouponError("");
                }}
                placeholder="Enter a coupon code"
                aria-label="Coupon code"
                maxLength={20}
              />
            </div>
            <button type="button" className="rv-apply" disabled={!couponInput.trim()} onClick={() => applyCoupon(couponInput)}>
              Apply
            </button>
          </div>
          {couponError ? (
            <p className="field-error" role="alert">
              {couponError}
            </p>
          ) : null}
          {coupon && discount > 0 ? (
            <p className="mt-2.5 text-sm font-semibold text-ok" role="status">
              Coupon {coupon.code} applied. You save {formatINR(discount)}.{" "}
              <button type="button" className={ui.linkButton} onClick={() => setCouponCode("")}>
                Remove
              </button>
            </p>
          ) : null}
        </SectionCard>
        ) : null}

        <div className="min-[860px]:sticky min-[860px]:top-24">
        <SectionCard icon={<Wallet aria-hidden="true" />} title="Payment Options">
          <fieldset className={ui.payOptions}>
            <legend className="sr-only">Payment option</legend>
            <label className={cn(ui.payOption, payMode === "part" && ui.payOptionActive)}>
              <input type="radio" name="payMode" checked={payMode === "part"} onChange={() => setPayMode("part")} />
              <span className="flex-1">
                <b className="flex justify-between gap-3">
                  <span className="flex flex-wrap items-center gap-2">Part Pay <em className="mmt-badge">{part.payNow > 0 ? "Pay less now" : "Pay later"}</em></span> <span>{formatINR(part.payNow)}</span>
                </b>
                <small>Pay rest to the driver ({formatINR(part.total - part.payNow)})</small>
              </span>
            </label>
            <label className={cn(ui.payOption, payMode === "full" && ui.payOptionActive)}>
              <input type="radio" name="payMode" checked={payMode === "full"} onChange={() => setPayMode("full")} />
              <span className="flex-1">
                <b className="flex justify-between gap-3">
                  <span className="flex flex-wrap items-center gap-2">Full Pay <em className="mmt-badge">No balance later</em></span> <span>{formatINR(full.total)}</span>
                </b>
                <small>Pay full amount now</small>
              </span>
            </label>
          </fieldset>
          {payMode === "part" ? (
            <p className="rv-info">
              <Info aria-hidden="true" />
              <span>
                {props.rules.partPayPercent > 0
                  ? `${props.rules.partPayPercent}% now. Pay the balance to the driver at the end of the trip, or online until ${describeMinutes(props.rules.balanceCutoffHours * 60)} before departure.`
                  : `Nothing to pay now. Pay the full amount to the driver at the end of the trip, or online until ${describeMinutes(props.rules.balanceCutoffHours * 60)} before departure.`}
              </span>
            </p>
          ) : null}

          <label className={cn(ui.check, ui.terms)}>
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            <span>
              <span>
                By proceeding to book, I agree to the{" "}
                <Link href="/terms" target="_blank" className="whitespace-nowrap">
                  Terms &amp; Conditions
                </Link>{" "}
                and{" "}
                <Link href="/cancellation-policy" target="_blank" className="whitespace-nowrap">
                  Cancellation Rules
                </Link>
                , and the{" "}
                <Link href="/privacy-policy" target="_blank" className="whitespace-nowrap">
                  Privacy Policy
                </Link>
                .
              </span>
            </span>
          </label>


          <button type="submit" className={cn("btn btn-gold mmt-pay rv-pay", ui.payButton)} disabled={busy}>
            <ShieldCheck aria-hidden="true" />
            {busy ? "Please wait..." : `Pay Now ${formatINR(quote.payNow)}`}
            {busy ? null : <ArrowRight aria-hidden="true" />}
          </button>
          <p className="rv-secure">
            <Lock aria-hidden="true" /> Secure payment by Razorpay. We never see your card details.
          </p>

          <div className="mt-4 grid gap-3 border-t border-line pt-3">
            <button
              type="button"
              className="mx-auto flex cursor-pointer items-center gap-2 border-0 bg-transparent px-2 py-1 text-base font-bold text-[#0a84e8]"
              aria-expanded={showBreakup}
              onClick={() => setShowBreakup((current) => !current)}
            >
              {showBreakup ? "Hide" : "View"} Fare Break up
              <ChevronDown className={cn("size-5 transition", showBreakup && "rotate-180")} aria-hidden="true" />
            </button>
            {showBreakup ? breakupLines : null}
          </div>
        </SectionCard>
        </div>
      </aside>

      {/* phones: the total and the pay button stay in reach while scrolling the long form */}
      {/* the floating call / WhatsApp buttons are hidden on this page, so the bar uses the full width: total on the left, a big button on the right */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-panel/95 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,27,45,0.12)] backdrop-blur min-[860px]:hidden">
        <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-4">
          <div className="min-w-0 shrink-0">
            <p className="text-xs leading-tight text-muted">{payMode === "part" ? (quote.payNow > 0 ? "Pay now (part pay)" : "Pay now (no advance)") : "Pay now (full)"}</p>
            <b className="mt-1 block font-(family-name:--font-display) text-2xl leading-none">{formatINR(quote.payNow)}</b>
          </div>
          <button type="submit" className="btn btn-gold min-h-12 min-w-0 flex-1 text-base" disabled={busy}>
            {busy ? "Please wait..." : quote.payNow > 0 ? "Pay now" : "Confirm booking"}
          </button>
        </div>
      </div>
    </form>

      {error
        ? createPortal(
            <div key={toastKey} className="rv-toast" role="alert" aria-live="assertive">
              <TriangleAlert aria-hidden="true" />
              <p>
                {error} {pendingBooking ? <Link href={`/bookings/${pendingBooking}`}>Open booking</Link> : null}
              </p>
              <button type="button" aria-label="Dismiss" onClick={() => setError("")}>
                <X aria-hidden="true" />
              </button>
            </div>,
            document.body,
          )
        : null}

      {loginOpen
        ? createPortal(
        <div
          className="mmt-dark fixed inset-0 z-[300] grid place-items-center overflow-y-auto bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log in to continue"
          onKeyDown={(event) => {
            if (event.key === "Escape") setLoginOpen(false);
          }}
        >
          <div className="relative w-full max-w-md">
            <button
              type="button"
              className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full bg-black/50 text-white hover:bg-black/70"
              aria-label="Close login"
              onClick={() => setLoginOpen(false)}
            >
              <X className="size-5" aria-hidden="true" />
            </button>
            <LoginForm
              next={props.loginPath}
              initialEmail={email.trim()}
              onSuccess={() => {
                setAuthed(true);
                setLoginOpen(false);
                void book();
              }}
            />
          </div>
        </div>,
          document.body,
        )
        : null}
    </>
  );
}
