import { useQuery } from '@tanstack/react-query'
import { getRoleBadges, getStaffRoles } from './modActions'

/** Cached emoji↔role map; rarely changes, so long staleTime. */
export function useModBadges() {
  return useQuery({
    queryKey: ['mod_role_badges'],
    queryFn: getRoleBadges,
    staleTime: 1000 * 60 * 30,
  })
}

/** Who is staff, as { userId: role }, so a staff badge can show wherever their name does. */
export function useStaffRoles() {
  return useQuery({
    queryKey: ['staff_roles'],
    queryFn: async () => Object.fromEntries((await getStaffRoles()).map((p) => [p.id, p.mod_role])),
    staleTime: 1000 * 60 * 30,
  })
}
