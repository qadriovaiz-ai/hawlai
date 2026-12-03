export async function canUseWebVoice(supabase: any, userId: string, dealershipId: string) {
  const [owner, member] = await Promise.all([
    supabase.from("dealerships").select("id").eq("id", dealershipId).eq("owner_id", userId).maybeSingle(),
    supabase.from("team_members").select("id").eq("dealership_id", dealershipId).eq("user_id", userId)
      .eq("status", "active").limit(1).maybeSingle(),
  ]);
  return Boolean((!owner.error && owner.data) || (!member.error && member.data));
}
