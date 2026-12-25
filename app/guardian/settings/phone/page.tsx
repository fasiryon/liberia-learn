import { redirect } from "next/navigation";

/** An older address. The phone number is on the settings page. */
export default function OldPhoneAddress() { redirect("/guardian/settings"); }
