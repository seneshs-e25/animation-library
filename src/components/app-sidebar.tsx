"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRightLeft,
  ChevronRight,
  GalleryHorizontal,
  Image as ImageIcon,
  ListCollapse,
  MousePointerClick,
  MoveDown,
  PanelTop,
  Pin,
  Sparkles,
  Type,
  type LucideIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { categories, getGroupEntries, getEntry } from "@/registry";
import { Eight25Logo } from "@/components/eight25-logo";

/** Sidebar icon per group. Kept here so the registry stays plain data. */
const groupIcons: Record<string, LucideIcon> = {
  "button-hovers": MousePointerClick,
  "image-hovers": ImageIcon,
  "scroll-triggers": MoveDown,
  "text-effects": Type,
  carousels: GalleryHorizontal,
  "pin-scrollers": Pin,
  tabs: PanelTop,
  accordions: ListCollapse,
  "page-transitions": ArrowRightLeft,
  backgrounds: Sparkles,
};

const iconClass =
  "text-muted-foreground transition-colors group-hover/menu-button:text-sidebar-accent-foreground";

const gettingStarted = [{ title: "Introduction", href: "/" }];

export function AppSidebar() {
  const pathname = usePathname();
  const activeSlug = pathname.startsWith("/components/") ? pathname.split("/")[2] : undefined;
  const activeEntry = activeSlug ? getEntry(activeSlug) : undefined;

  return (
    <Sidebar className="border-r-0">
      <SidebarHeader className="px-4 pt-5 pb-2">
        <Link href="/" className="flex items-center gap-2.5 text-[15px] font-medium tracking-tight">
          <Eight25Logo className="h-3.5 w-auto shrink-0" />
          <span aria-hidden className="h-3.5 w-px bg-foreground/20" />
          Animation Library
        </Link>
      </SidebarHeader>

      <SidebarContent className="px-2 pb-6">
        <SidebarGroup>
          <SidebarGroupLabel>Getting started</SidebarGroupLabel>
          <SidebarMenu>
            {gettingStarted.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton asChild isActive={pathname === item.href}>
                  <Link href={item.href}>{item.title}</Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>

        {categories.map((category) => (
          <SidebarGroup key={category.id}>
            <SidebarGroupLabel>{category.title}</SidebarGroupLabel>
            <SidebarMenu>
              {category.groups.map((group) => {
                const entries = getGroupEntries(category.id, group.id);
                const Icon = groupIcons[group.id];

                if (entries.length === 0) {
                  return (
                    <SidebarMenuItem key={group.id}>
                      <SidebarMenuButton disabled className="opacity-50">
                        {Icon && <Icon className={iconClass} />}
                        {group.title}
                        <span className="ml-auto text-[11px] text-muted-foreground">Soon</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                }

                const containsActive =
                  activeEntry?.category === category.id && activeEntry.group === group.id;

                return (
                  <Collapsible
                    key={group.id}
                    defaultOpen={containsActive || category.id === "interactions"}
                    className="group/collapsible"
                    asChild
                  >
                    <SidebarMenuItem>
                      <CollapsibleTrigger asChild>
                        <SidebarMenuButton>
                          {Icon && <Icon className={iconClass} />}
                          {group.title}
                          <ChevronRight className="ml-auto text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-[state=open]/collapsible:rotate-90 motion-reduce:transition-none" />
                        </SidebarMenuButton>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <SidebarMenuSub className="mr-0 pr-0">
                          {entries.map((entry) => (
                            <SidebarMenuSubItem key={entry.slug}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={entry.slug === activeSlug}
                              >
                                <Link href={`/components/${entry.slug}`}>{entry.title}</Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  );
}
