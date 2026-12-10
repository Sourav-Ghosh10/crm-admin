import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Plus,
  Edit,
  Eye,
  EyeOff,
  UserCheck,
  UserX,
  RefreshCcw,
  RefreshCw,
  KeyRound,
  Lock,
  Clock,
  Globe,
  FileText,
  MoreVertical,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { User, UserFilters, EmploymentType } from "../../types/user.types";

import { useDebounce } from "../../hooks/useDebounce";
import { useConfirmation } from "../../hooks/useConfirmation";
import { cn } from "../../lib/utils";
import Button from "../../components/common/Button";
import Avatar from "../../components/common/Avatar";
import Table from "../../components/common/Table";
import Modal, { ModalFooter } from "../../components/common/Modal/Modal";
import Input from "../../components/common/Input";
import { userService } from "../../services/userService";
import type { EmployeePresence } from "../../services/userService";
import { departmentService } from "../../services/departmentService";
import { roleService } from "../../services/roleService";
import { locationService } from "../../services/locationService";
import { scheduleService } from "../../services/scheduleService";
import type { Department, OfficeLocation } from "../../types/organization.types";
import type { Role } from "../../types/role.types";
import GlobalLoader from "../../components/common/LoadingSpinner/GlobalLoader";
import EmptyState from "../../components/common/EmptyState/EmptyState";
import UnifiedFilter from "../../components/common/Filter/UnifiedFilter";
import FilterDropdown from "../../components/common/Filter/FilterDropdown";
import Pagination from "../../components/common/Pagination";
import { getErrorMessage } from "../../utils/errorHandling";
import { useAppSelector } from "../../store/hooks";
import { SearchInput } from "../../components/common/Search/SearchInput";
import { usePermissions } from "../../hooks/usePermissions";
import { PERMISSIONS } from "../../config/permissions";
import UserDocumentsModal from "../../components/features/users/UserDocumentsModal";

// ─── Presence helpers ───────────────────────────────────────────────
const ONLINE_THRESHOLD_MS = 3 * 60 * 1000; // 3 minutes
const PRESENCE_POLL_INTERVAL_MS = 90 * 1000; // 90 seconds

const isUserOnline = (lastActiveAt: string | null | undefined): boolean => {
  if (!lastActiveAt) return false;
  return new Date(lastActiveAt).getTime() > Date.now() - ONLINE_THRESHOLD_MS;
};

const getTimeAgo = (dateStr: string | null | undefined): string => {
  if (!dateStr) return "";
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs} hour${diffHrs > 1 ? "s" : ""} ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 30) return `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;
  return "long time ago";
};
// ────────────────────────────────────────────────────────────────────

const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "America/New_York", label: "USA (EST)" },
  { value: "America/Chicago", label: "USA (CST)" },
  { value: "America/Denver", label: "USA (MST)" },
  { value: "America/Los_Angeles", label: "USA (PST)" },
];

const getStatusBadge = (isActive: boolean) => {
  return (
    <span
      className={cn(
        "px-4 py-1.5 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all",
        isActive
          ? "bg-success/10 text-success border border-success/20 shadow-sm shadow-success/5"
          : "bg-muted text-foreground-tertiary border border-border shadow-sm",
      )}
    >
      {isActive ? "Active" : "Inactive"}
    </span>
  );
};

const getRoleBadge = (role: string | Role) => {
  const roleName = typeof role === 'string' ? role : role?.name || 'Unknown';
  const variants: Record<string, string> = {
    admin: "bg-primary/10 text-primary border-primary/20",
    hr: "bg-pink-500/10 text-pink-600 border-pink-500/20",
    manager: "bg-amber-500/10 text-amber-600 border-amber-500/20",
    employee: "bg-blue-500/10 text-blue-600 border-blue-500/20"
  };

  return (
    <span className={cn(
      "px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all",
      variants[roleName.toLowerCase()] || variants.employee
    )}>
      {roleName}
    </span>
  );
};

const UserList: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Get filters from URL or defaults
  const [searchTerm, setSearchTerm] = useState(searchParams.get("search") || "");
  const debouncedSearchTerm = useDebounce(searchTerm, 700);
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get("status") || "all");
  const [deptFilter, setDeptFilter] = useState<string>(searchParams.get("dept") || "all");
  const [roleFilter, setRoleFilter] = useState<string>(searchParams.get("role") || "all");
  const [typeFilter, setTypeFilter] = useState<string>(searchParams.get("type") || "all");
  const [locationFilter, setLocationFilter] = useState<string>(searchParams.get("location") || "all");
  const initialPage = Number(searchParams.get("page")) || 1;

  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [hasData, setHasData] = useState(true); // Track if any data exists
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [locations, setLocations] = useState<OfficeLocation[]>([]);

  // Restrict locations if current admin user has allowedLocations set (Super Admin is never restricted)
  const authUser = useAppSelector((state) => state.auth.user);
  const authRoleName =
    authUser?.employment?.role && typeof authUser.employment.role === 'object'
      ? (authUser.employment.role as { name?: string }).name
      : authUser?.employment?.role;
  const isSuperAdmin = String(authRoleName).toLowerCase() === 'super admin';

  const isLocationRestricted = Boolean(
    !isSuperAdmin &&
    authUser?.isAdmin &&
    Array.isArray(authUser?.allowedLocations) &&
    authUser.allowedLocations.length > 0 &&
    !authUser.allowedLocations.includes('all') &&
    !authUser.allowedLocations.includes('*')
  );

  const availableLocations = React.useMemo(() => {
    if (!isLocationRestricted || !authUser?.allowedLocations) {
      return locations;
    }
    const allowed = authUser.allowedLocations.map(l => l.trim().toLowerCase());
    return locations.filter(l => allowed.includes(l.name.trim().toLowerCase()));
  }, [locations, isLocationRestricted, authUser?.allowedLocations]);

  // Pagination state
  const [page, setPage] = useState(initialPage);
  const [limit, setLimit] = useState(6);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  // Password change modal state
  const [documentsModalUser, setDocumentsModalUser] = useState<User | null>(null);
  const [actionMenu, setActionMenu] = useState<{
    user: User;
    top: number;
    right: number;
    openUp: boolean;
    isSelf: boolean;
  } | null>(null);

  useEffect(() => {
    if (!actionMenu) return;
    const closeMenu = () => setActionMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionMenu(null);
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [actionMenu]);
  const [passwordModalUser, setPasswordModalUser] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  // Timezone Shift Modal state
  const [isTimezoneModalOpen, setIsTimezoneModalOpen] = useState(false);
  const [selectedTimezone, setSelectedTimezone] = useState("Asia/Kolkata");
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'subtract'>('add');
  const [adjustHours, setAdjustHours] = useState(1);
  const [adjustMinutes, setAdjustMinutes] = useState(0);
  const [syncFutureSchedules, setSyncFutureSchedules] = useState(true);
  const [timezonesSummary, setTimezonesSummary] = useState<{ timezone: string; count: number }[]>([]);
  const [isAdjustingTimezone, setIsAdjustingTimezone] = useState(false);
  const [timezoneError, setTimezoneError] = useState("");

  // Sync state to URL
  useEffect(() => {
    const params: Record<string, string> = {};
    if (debouncedSearchTerm) params.search = debouncedSearchTerm;
    if (statusFilter !== "all") params.status = statusFilter;
    if (deptFilter !== "all") params.dept = deptFilter;
    if (roleFilter !== "all") params.role = roleFilter;
    if (typeFilter !== "all") params.type = typeFilter;
    if (locationFilter !== "all") params.location = locationFilter;
    if (page > 1) params.page = page.toString();
    
    setSearchParams(params, { replace: true });
  }, [debouncedSearchTerm, statusFilter, deptFilter, roleFilter, typeFilter, locationFilter, page, setSearchParams]);

  // ─── Presence state ──────────────────────────────────────────────
  const [presenceMap, setPresenceMap] = useState<Map<string, EmployeePresence>>(new Map());
  const presenceIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchPresence = useCallback(async () => {
    try {
      // Skip if tab is not visible
      if (document.hidden) return;
      const data = await userService.getPresence();
      const map = new Map<string, EmployeePresence>();
      data.forEach((emp) => map.set(emp._id, emp));
      setPresenceMap(map);
    } catch (err) {
      console.error("Failed to fetch presence:", err);
    }
  }, []);

  // Initial presence fetch + light polling every 90 seconds
  useEffect(() => {
    fetchPresence();
    presenceIntervalRef.current = setInterval(fetchPresence, PRESENCE_POLL_INTERVAL_MS);
    return () => {
      if (presenceIntervalRef.current) clearInterval(presenceIntervalRef.current);
    };
  }, [fetchPresence]);
  // ────────────────────────────────────────────────────────────────

  const { confirm, ConfirmationDialog } = useConfirmation();

  // Permissions
  const { hasPermission: canCreate } = usePermissions(PERMISSIONS.EMPLOYEE_CREATE);
  const { hasPermission: canEdit } = usePermissions(PERMISSIONS.EMPLOYEE_EDIT);
  const { hasPermission: canDelete } = usePermissions(PERMISSIONS.EMPLOYEE_DELETE);
  const { hasPermission: canManageSchedule } = usePermissions(PERMISSIONS.SCHEDULE_MANAGE);

  const fetchUsers = React.useCallback(async (currentPage: number) => {
    try {
      setLoading(true);
      const filters: UserFilters = {
        page: currentPage,
        limit,
      };

      if (debouncedSearchTerm.trim()) {
        filters.search = debouncedSearchTerm.trim();
      }

      if (statusFilter === "active") filters.isActive = true;
      if (statusFilter === "inactive") filters.isActive = false;

      if (deptFilter !== "all") {
        filters.department = deptFilter;
      }

      if (roleFilter !== "all") {
        filters.roleId = roleFilter;
      }

      if (typeFilter !== "all") {
        filters.employmentType = typeFilter as EmploymentType;
      }

      if (locationFilter !== "all") {
        filters.location = locationFilter;
      }

      const response = await userService.getAll(filters);
      setUsers(response.users);
      setTotal(response.total);
      setTotalPages(response.totalPages);

      // Only disable search if there's no data AND no active filters/search
      const hasActiveFilters = debouncedSearchTerm.trim() || statusFilter !== "all" || deptFilter !== "all" || roleFilter !== "all" || typeFilter !== "all" || locationFilter !== "all";
      if (!hasActiveFilters && response.total === 0) {
        setHasData(false);
      } else if (response.total > 0) {
        setHasData(true);
      }
    } catch (error) {
      console.error("Failed to fetch users:", error);
    } finally {
      setLoading(false);
      setIsInitialLoading(false);
    }
  }, [debouncedSearchTerm, statusFilter, deptFilter, roleFilter, typeFilter, locationFilter, limit]);

  // Fetch departments, roles, and work locations on mount
  React.useEffect(() => {
    const loadFilters = async () => {
      try {
        const [deptRes, roleRes, locRes] = await Promise.all([
          departmentService.getAll({ limit: 100, isActive: true }),
          roleService.getAll({ limit: 100, isActive: true }),
          locationService.getAll({ limit: 100 })
        ]);
        setDepartments(deptRes.data);
        setRoles(roleRes.data);
        setLocations(locRes.data);
      } catch (error) {
        console.error("Failed to fetch filters:", error);
      }
    };
    loadFilters();
  }, []);

  // Handle search, status filter, and limit changes
  React.useEffect(() => {
    setPage(1);
    fetchUsers(1);
  }, [fetchUsers]);

  const handleLimitChange = (newLimit: number) => {
    setLimit(newLimit);
  };

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    fetchUsers(newPage);
  };

  const handleAddUser = () => {
    navigate("/users/create");
  };

  const handleEditUser = (user: User) => {
    const isSelf = Boolean(
      authUser && (
        String(authUser._id || authUser.id) === String(user._id || user.id) ||
        (authUser.employeeId && authUser.employeeId === user.employeeId)
      )
    );
    if (isSelf) return;
    navigate(`/users/edit/${user._id}`);
  };

  const handleToggleStatus = async (user: User) => {
    const action = user.isActive ? "deactivate" : "activate";
    const confirmed = await confirm({
      title: `${action.charAt(0).toUpperCase() + action.slice(1)} User`,
      message: `Are you sure you want to ${action} this user?`,
      confirmLabel: action.charAt(0).toUpperCase() + action.slice(1),
      variant: user.isActive ? 'danger' : 'info'
    });

    if (confirmed) {
      try {
        await userService.delete(user._id, !user.isActive);
        await fetchUsers(page);
      } catch (error) {
        console.error(`Failed to ${action} user:`, error);
        const errorMessage = getErrorMessage(error, `Failed to ${action} user`);
        const errorMessageStr = Array.isArray(errorMessage) ? errorMessage.join(', ') : errorMessage;
        await confirm({
          title: "Error",
          message: errorMessageStr,
          confirmLabel: "OK",
          variant: "danger"
        });
      }
    }
  };
  const handleResetRoster = async () => {
    const confirmed = await confirm({
      title: "Reset All Rosters",
      message: "Are you sure you want to reset all employee rosters from today up to Sunday? This will overwrite any manual adjustments with profile defaults.",
      confirmLabel: "Reset Roster",
      variant: "danger"
    });

    if (confirmed) {
      try {
        setLoading(true);
        await scheduleService.resetRoster();
        await confirm({
          title: "Success",
          message: "Rosters have been reset and regenerated successfully up to Sunday.",
          confirmLabel: "OK",
          variant: "success"
        });
      } catch (error) {
        console.error("Failed to reset roster:", error);
        const errorMessage = getErrorMessage(error, "Failed to reset roster");
        await confirm({
          title: "Error",
          message: Array.isArray(errorMessage) ? errorMessage.join(', ') : errorMessage,
          confirmLabel: "OK",
          variant: "danger"
        });
      } finally {
        setLoading(false);
      }
    }
  };

  const handleResetIndividualRoster = async (user: User) => {
    const confirmed = await confirm({
      title: "Reset Employee Roster",
      message: `Are you sure you want to reset the roster for ${user.personalInfo.firstName} ${user.personalInfo.lastName} from today up to Sunday?`,
      confirmLabel: "Reset Roster",
      variant: "danger"
    });

    if (confirmed) {
      try {
        setLoading(true);
        await scheduleService.resetRoster(user._id);
        await confirm({
          title: "Success",
          message: `Roster for ${user.personalInfo.firstName} has been reset successfully.`,
          confirmLabel: "OK",
          variant: "success"
        });
      } catch (error) {
        console.error("Failed to reset individual roster:", error);
        const errorMessage = getErrorMessage(error, "Failed to reset roster");
        await confirm({
          title: "Error",
          message: Array.isArray(errorMessage) ? errorMessage.join(', ') : errorMessage,
          confirmLabel: "OK",
          variant: "danger"
        });
      } finally {
        setLoading(false);
      }
    }
  };

  const handleOpenPasswordModal = (user: User) => {
    setPasswordModalUser(user);
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setPasswordError("");
  };

  const handlePasswordSubmit = async (e: React.FormEvent | React.MouseEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;

    if (!newPassword || newPassword.length < 6) {
      setPasswordError("Password must be at least 6 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Confirm password does not match password.");
      return;
    }

    try {
      setIsChangingPassword(true);
      setPasswordError("");
      await userService.changePassword(passwordModalUser._id, {
        password: newPassword,
        confirmPassword: confirmPassword,
      });
      await confirm({
        title: "Success",
        message: `Password for ${passwordModalUser.personalInfo.firstName} ${passwordModalUser.personalInfo.lastName} has been changed successfully.`,
        confirmLabel: "OK",
        variant: "success",
      });
      setPasswordModalUser(null);
    } catch (err) {
      console.error("Failed to change password:", err);
      const msg = getErrorMessage(err, "Failed to change password");
      setPasswordError(Array.isArray(msg) ? msg.join(", ") : msg);
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleOpenTimezoneModal = async () => {
    setIsTimezoneModalOpen(true);
    setTimezoneError("");
    try {
      const summary = await userService.getTimezonesSummary();
      setTimezonesSummary(summary);
      if (summary.length > 0 && !summary.some((s) => s.timezone === selectedTimezone)) {
        setSelectedTimezone(summary[0].timezone);
      }
    } catch (err) {
      console.error("Failed to fetch timezones summary:", err);
    }
  };

  const handleAdjustTimezoneSubmit = async (e?: React.FormEvent | React.MouseEvent) => {
    if (e) e.preventDefault();
    if (!selectedTimezone) {
      setTimezoneError("Please select a timezone.");
      return;
    }
    if (adjustHours === 0 && adjustMinutes === 0) {
      setTimezoneError("Please specify at least 1 minute or 1 hour to adjust.");
      return;
    }

    try {
      setIsAdjustingTimezone(true);
      setTimezoneError("");
      const response = await userService.adjustTimezoneHours({
        timezone: selectedTimezone,
        direction: adjustDirection,
        hours: adjustHours,
        minutes: adjustMinutes,
        syncFutureSchedules,
      });

      setIsTimezoneModalOpen(false);
      await confirm({
        title: "Shift Times Adjusted",
        message:
          response.message ||
          `Successfully shifted working hours for ${response.data?.updatedUsersCount || 0} employee(s).`,
        confirmLabel: "OK",
        variant: "success",
      });
      await fetchUsers(page);
    } catch (err) {
      console.error("Failed to adjust timezone working hours:", err);
      const msg = getErrorMessage(err, "Failed to adjust timezone shift times");
      setTimezoneError(Array.isArray(msg) ? msg.join(", ") : msg);
    } finally {
      setIsAdjustingTimezone(false);
    }
  };

  const timezoneOptionsWithCount = React.useMemo(() => {
    return TIMEZONE_OPTIONS.map((tz) => {
      const found = timezonesSummary.find((s) => s.timezone === tz.value);
      return {
        ...tz,
        count: found ? found.count : 0,
      };
    });
  }, [timezonesSummary]);

  const selectedTzCount =
    timezoneOptionsWithCount.find((t) => t.value === selectedTimezone)?.count || 0;

   const columns = [
    {
      _id: "name",
      label: "Employee Profile",
      format: (_: unknown, row: User) => {
        const presence = presenceMap.get(row._id);
        const lastActive = presence?.lastActiveAt || row.lastActiveAt;
        const online = isUserOnline(lastActive);

        return (
          <Button
            variant="ghost"
            onClick={() => navigate(`/users/${row._id}`)}
            className="group text-left h-auto p-0 hover:bg-transparent flex items-center gap-4 py-1"
          >
            <div className="relative">
              <Avatar
                src={row.personalInfo.profilePicture}
                firstName={row.personalInfo.firstName}
                lastName={row.personalInfo.lastName}
                size="lg"
                className="group-hover:scale-105 group-hover:rotate-3 transition-transform"
              />
              <div
                className={cn(
                  "absolute -bottom-1 -right-1 w-4 h-4 rounded-full border-2 border-surface transition-colors",
                  online ? "bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.6)]" : "bg-gray-400"
                )}
              />
            </div>
            <div>
              <div className="font-bold text-foreground group-hover:text-primary transition-colors text-base leading-snug">
                {row.personalInfo.firstName} {row.personalInfo.lastName}
              </div>
              <div className="text-xs font-medium text-foreground-tertiary flex items-center gap-2">
                <span className="bg-muted px-1.5 py-0.5 rounded-md border border-border/50">{row.employeeId}</span>
                <span className="opacity-30">•</span>
                <span className="truncate max-w-[150px]">{row.personalInfo.email}</span>
              </div>
            </div>
          </Button>
        );
      },
    },
    {
      _id: "presence",
      label: "Presence",
      format: (_: unknown, row: User) => {
        const presence = presenceMap.get(row._id);
        const lastActive = presence?.lastActiveAt || row.lastActiveAt;
        const online = isUserOnline(lastActive);

        return (
          <div className="flex items-center gap-2.5">
            <div className="relative flex items-center justify-center">
              <span
                className={cn(
                  "block w-2.5 h-2.5 rounded-full transition-colors",
                  online ? "bg-emerald-500" : "bg-gray-400"
                )}
              />
              {online && (
                <span className="absolute inline-flex w-2.5 h-2.5 rounded-full bg-emerald-400 opacity-75 animate-ping" />
              )}
            </div>
            <div className="flex flex-col">
              <span
                className={cn(
                  "text-xs font-bold uppercase tracking-wider",
                  online ? "text-emerald-600" : "text-foreground-tertiary"
                )}
              >
                {online ? "Online" : "Offline"}
              </span>
              {!online && lastActive && (
                <span className="text-[10px] text-foreground-tertiary/70 leading-tight">
                  Last seen {getTimeAgo(lastActive)}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      _id: "role",
      label: "Authority",
      format: (_: unknown, row: User) => getRoleBadge(row.employment.role),
    },
    {
      _id: "department",
      label: "Division & Role",
      format: (_: unknown, row: User) => (
        <div className="space-y-1">
          <div className="font-bold text-foreground-secondary text-sm">{row.employment.department}</div>
          <div className="text-[10px] font-black uppercase text-foreground-tertiary tracking-tighter bg-muted/50 px-2 py-0.5 rounded-lg border border-border/30 w-fit">
            {row.employment.designation}
          </div>
        </div>
      )
    },
    {
      _id: "status",
      label: "Availability",
      format: (_: unknown, row: User) => getStatusBadge(row.isActive),
    },
    {
      _id: "actions",
      label: "Actions",
      align: "center" as const,
      format: (_: unknown, row: User) => {
        const isSelf = Boolean(
          authUser && (
            String(authUser._id || authUser.id) === String(row._id || row.id) ||
            (authUser.employeeId && authUser.employeeId === row.employeeId)
          )
        );

        const isMenuOpen = actionMenu?.user._id === row._id;

        return (
          <div className="flex items-center justify-center">
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => {
                e.stopPropagation();
                if (isMenuOpen) {
                  setActionMenu(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const openUp = window.innerHeight - rect.bottom < 250;
                setActionMenu({
                  user: row,
                  top: openUp ? rect.top - 6 : rect.bottom + 6,
                  right: Math.max(12, window.innerWidth - rect.right),
                  openUp,
                  isSelf,
                });
              }}
              className={cn(
                "w-9 h-9 rounded-xl hover:bg-muted text-foreground-secondary transition-all",
                isMenuOpen && "bg-muted text-foreground"
              )}
              title="Actions"
              aria-label="Actions"
            >
              <MoreVertical className="w-4 h-4" />
            </Button>
          </div>
        );
      },
    },
  ];

  if (isInitialLoading) {
    return <GlobalLoader fullScreen message="Loading Directory..." />;
  }

  return (
    <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-700 px-2 sm:px-0">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 sm:gap-6">
        <div>
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-foreground tracking-tight">User Directory</h1>
          <p className="text-sm sm:text-base text-foreground-tertiary mt-2 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-primary" />
            Manage and monitor your global workforce efficiency.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:gap-3 w-full md:w-auto">
          {canManageSchedule && (
            <Button
              variant="outline"
              onClick={handleOpenTimezoneModal}
              startIcon={<Clock className="w-4 h-4 sm:w-5 sm:h-5" />}
              className="border-primary/20 text-primary hover:bg-primary/5"
            >
              Adjust Shift by Timezone
            </Button>
          )}
          {canManageSchedule && (
            <Button
              variant="outline"
              onClick={handleResetRoster}
              startIcon={<RefreshCcw className="w-4 h-4 sm:w-5 sm:h-5" />}
              className="border-primary/20 text-primary hover:bg-primary/5"
            >
              Reset Roster
            </Button>
          )}
          {canCreate && (
            <Button
              onClick={handleAddUser}
              startIcon={<Plus className="w-4 h-4 sm:w-5 sm:h-5" />}
            >
              Onboard Talent
            </Button>
          )}
        </div>
      </div>

      <div className="relative z-10 flex flex-col lg:flex-row gap-4 items-center p-4 rounded-[2rem] border border-border/50 bg-surface/50 backdrop-blur-md shadow-sm">
        <div className="flex-1 w-full">
          <SearchInput
            value={searchTerm}
            onChange={setSearchTerm}
            searchKey="users"
            placeholder="Search name, ID..."
            disabled={!hasData}
          />
        </div>

        <div className="shrink-0 flex items-center justify-end gap-2">
          <UnifiedFilter
            filters={[
              {
                id: "dept",
                label: "Department",
                value: deptFilter,
                onChange: setDeptFilter,
                options: [
                  { value: "all", label: "All Departments" },
                  ...departments.map(d => ({ value: d.name, label: d.name }))
                ]
              },
              {
                id: "role",
                label: "Role",
                value: roleFilter,
                onChange: setRoleFilter,
                options: [
                  { value: "all", label: "All Roles" },
                  ...roles.map(r => ({ value: r._id, label: r.name }))
                ]
              },
              {
                id: "type",
                label: "Employment Type",
                value: typeFilter,
                onChange: setTypeFilter,
                options: [
                  { value: "all", label: "All Types" },
                  { value: "full-time", label: "Full-Time" },
                  { value: "part-time", label: "Part-Time" },
                  { value: "contract", label: "Contract" },
                  { value: "intern", label: "Intern" },
                ]
              },
              {
                id: "status",
                label: "Status",
                value: statusFilter,
                onChange: setStatusFilter,
                options: [
                  { value: "all", label: "All Status" },
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                ]
              },
              {
                id: "location",
                label: "Work Location",
                value: locationFilter,
                onChange: setLocationFilter,
                options: [
                  ...(availableLocations.length > 1 || !isLocationRestricted
                    ? [{ value: "all", label: isLocationRestricted ? "All Permitted Locations" : "All Locations" }]
                    : []),
                  ...availableLocations.map(l => ({ value: l.name, label: l.name }))
                ]
              }
            ]}
          />
        </div>
      </div>

      <div className="bg-surface rounded-xl sm:rounded-xl border border-border/40 shadow-2xl shadow-black/[0.03] overflow-hidden relative min-h-[400px]">
        {loading && (
          <div className="absolute inset-0 bg-surface/50 backdrop-blur-sm z-50 flex flex-col items-center justify-center gap-4 animate-in fade-in duration-300">
            <div className="w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            <p className="text-xs font-black uppercase tracking-widest text-primary animate-pulse">Syncing Directory...</p>
          </div>
        )}
        <Table
          columns={columns}
          rows={users}
          className="border-none"
          tableClassName="min-w-[640px]"
          emptyState={
            <EmptyState
              title="No personnel found"
              description={searchTerm ? `No results for "${searchTerm}"` : "The directory is currently empty."}
              className="py-20"
            />
          }
        />
    </div>

      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-2 sm:px-4">
        <div className="flex items-center gap-3">
          <p className="text-xs sm:text-sm font-bold text-foreground-tertiary uppercase tracking-widest bg-muted/50 px-3 sm:px-4 py-2 rounded-2xl border border-border/30">
            Page <span className="text-primary">{page}</span> of {totalPages || 1} (Total: {total})
          </p>
          <div className="relative group">
            <FilterDropdown
              value={limit.toString()}
              options={[6, 12, 24, 50].map(v => ({ value: v.toString(), label: `${v} / Page` }))}
              onChange={(v) => handleLimitChange(Number(v))}
              className="
              h-9 px-3 rounded-xl border-border/50
              text-xs font-bold text-foreground-tertiary
              hover:text-foreground-tertiary
              focus:text-foreground-tertiary
              data-[state=open]:text-foreground-tertiary
            "
              align="start"
            />
          </div>
        </div>

        {totalPages > 1 && (
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        )}
      </div>

      <Modal
        open={!!passwordModalUser}
        onClose={() => !isChangingPassword && setPasswordModalUser(null)}
        title={`Change Password - ${passwordModalUser?.personalInfo.firstName || ""} ${passwordModalUser?.personalInfo.lastName || ""}`}
        maxWidth="sm"
      >
        <form id="change-password-form" onSubmit={handlePasswordSubmit} className="space-y-4 pt-2">
          <div className="bg-muted/30 p-3.5 rounded-xl border border-border/50 text-xs text-foreground-secondary flex items-center gap-3 mb-4 shadow-sm">
            <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <span>
              Set a new login password for <strong className="text-foreground">{passwordModalUser?.personalInfo.firstName} {passwordModalUser?.personalInfo.lastName}</strong> ({passwordModalUser?.employeeId}).
            </span>
          </div>

          <Input
            label="Password"
            type={showNewPassword ? "text" : "password"}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Enter new password"
            required
            autoComplete="new-password"
            endAdornment={
              <Button
                variant="ghost"
                size="icon"
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                className="hover:text-primary transition-colors focus:outline-none h-8 w-8"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </Button>
            }
          />

          <Input
            label="Confirm password"
            type={showConfirmPassword ? "text" : "password"}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Confirm new password"
            required
            autoComplete="new-password"
            endAdornment={
              <Button
                variant="ghost"
                size="icon"
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="hover:text-primary transition-colors focus:outline-none h-8 w-8"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </Button>
            }
          />

          {passwordError && (
            <div className="p-3 bg-error/10 border border-error/20 rounded-xl text-error text-xs font-medium">
              {passwordError}
            </div>
          )}

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPasswordModalUser(null)}
              disabled={isChangingPassword}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="change-password-form"
              onClick={(e) => {
                if (!newPassword || !confirmPassword || isChangingPassword) return;
                handlePasswordSubmit(e);
              }}
              variant="default"
              disabled={isChangingPassword || !newPassword || !confirmPassword}
            >
              {isChangingPassword ? "Updating..." : "Update Password"}
            </Button>
          </ModalFooter>
        </form>
      </Modal>

      {/* Timezone Shift Modal */}
      <Modal
        open={isTimezoneModalOpen}
        onClose={() => !isAdjustingTimezone && setIsTimezoneModalOpen(false)}
        title="Adjust Shift Times by Timezone"
        maxWidth="md"
      >
        <form id="adjust-timezone-form" onSubmit={handleAdjustTimezoneSubmit} className="space-y-5">
          <p className="text-xs sm:text-sm text-foreground-tertiary">
            Bulk adjust Start Time and End Time for all active employees assigned to a specific timezone (e.g., for Daylight Saving Time or seasonal shift realignment).
          </p>

          {/* Timezone Selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-foreground">
              Select Timezone <span className="text-error">*</span>
            </label>
            <select
              value={selectedTimezone}
              onChange={(e) => setSelectedTimezone(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl border border-border bg-surface text-foreground font-medium text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
            >
              {timezoneOptionsWithCount.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label} {tz.count > 0 ? `(${tz.count} employee${tz.count > 1 ? "s" : ""})` : "(0 employees)"}
                </option>
              ))}
            </select>
            <div className="text-[11px] text-foreground-tertiary flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-primary" />
              <span>
                <strong>{selectedTzCount}</strong> active employee{selectedTzCount === 1 ? "" : "s"} currently in this timezone
              </span>
            </div>
          </div>

          {/* Direction Toggle */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-foreground">
              Adjustment Direction
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAdjustDirection("add")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border font-semibold text-sm transition-all cursor-pointer",
                  adjustDirection === "add"
                    ? "bg-primary text-white border-primary shadow-sm"
                    : "bg-surface text-foreground border-border hover:bg-muted"
                )}
              >
                <span>Advance / Forward (+)</span>
              </button>
              <button
                type="button"
                onClick={() => setAdjustDirection("subtract")}
                className={cn(
                  "flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border font-semibold text-sm transition-all cursor-pointer",
                  adjustDirection === "subtract"
                    ? "bg-primary text-white border-primary shadow-sm"
                    : "bg-surface text-foreground border-border hover:bg-muted"
                )}
              >
                <span>Delay / Backward (−)</span>
              </button>
            </div>
          </div>

          {/* Quick Presets */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-foreground-tertiary">
              Quick Presets
            </label>
            <div className="flex flex-wrap gap-2">
              {[
                { label: "+1 Hour", dir: "add" as const, h: 1, m: 0 },
                { label: "−1 Hour", dir: "subtract" as const, h: 1, m: 0 },
                { label: "+30 Mins", dir: "add" as const, h: 0, m: 30 },
                { label: "−30 Mins", dir: "subtract" as const, h: 0, m: 30 },
                { label: "+2 Hours", dir: "add" as const, h: 2, m: 0 },
                { label: "−2 Hours", dir: "subtract" as const, h: 2, m: 0 },
              ].map((preset) => {
                const isActive =
                  adjustDirection === preset.dir &&
                  adjustHours === preset.h &&
                  adjustMinutes === preset.m;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setAdjustDirection(preset.dir);
                      setAdjustHours(preset.h);
                      setAdjustMinutes(preset.m);
                    }}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer",
                      isActive
                        ? "bg-primary text-white border-primary shadow-sm"
                        : "bg-surface text-foreground border-border/80 hover:bg-muted"
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Amount (Hours & Minutes) */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-foreground">
                Hours
              </label>
              <input
                type="number"
                min="0"
                max="23"
                value={adjustHours}
                onChange={(e) => setAdjustHours(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
                className="w-full px-4 py-2 rounded-xl border border-border bg-surface text-foreground font-medium text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-foreground">
                Minutes
              </label>
              <select
                value={adjustMinutes}
                onChange={(e) => setAdjustMinutes(Number(e.target.value) || 0)}
                className="w-full px-4 py-2 rounded-xl border border-border bg-surface text-foreground font-medium text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
              >
                <option value={0}>0 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
              </select>
            </div>
          </div>

          {/* Auto Sync Future Schedules checkbox */}
          <label className="flex items-start gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={syncFutureSchedules}
              onChange={(e) => setSyncFutureSchedules(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-border text-primary focus:ring-primary/20"
            />
            <span className="text-xs font-medium text-foreground">
              Automatically sync upcoming roster schedules (from today onwards) to match the new working hours
            </span>
          </label>

          {timezoneError && (
            <div className="p-3 bg-error/10 border border-error/20 rounded-xl text-error text-xs font-medium">
              {timezoneError}
            </div>
          )}

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsTimezoneModalOpen(false)}
              disabled={isAdjustingTimezone}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="adjust-timezone-form"
              onClick={(e) => {
                if (isAdjustingTimezone || (adjustHours === 0 && adjustMinutes === 0) || selectedTzCount === 0) return;
                handleAdjustTimezoneSubmit(e);
              }}
              variant="default"
              disabled={isAdjustingTimezone || (adjustHours === 0 && adjustMinutes === 0) || selectedTzCount === 0}
              className="cursor-pointer"
            >
              {isAdjustingTimezone
                ? "Applying..."
                : `Apply Shift (${selectedTzCount} Employee${selectedTzCount === 1 ? "" : "s"})`}
            </Button>
          </ModalFooter>
        </form>
      </Modal>

      {ConfirmationDialog}

      <UserDocumentsModal
        isOpen={Boolean(documentsModalUser)}
        onClose={() => setDocumentsModalUser(null)}
        user={documentsModalUser}
        canManage={canEdit}
      />

      {actionMenu && (
        <div
          style={{
            top: actionMenu.top,
            right: actionMenu.right,
            transform: actionMenu.openUp ? "translateY(-100%)" : undefined,
          }}
          className="fixed z-50 w-52 bg-surface border border-border rounded-xl shadow-2xl py-1.5 animate-in fade-in zoom-in-95 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const target = actionMenu.user;
              setActionMenu(null);
              navigate(`/users/${target._id}`);
            }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors text-left cursor-pointer"
          >
            <Eye className="w-4 h-4 shrink-0" />
            <span>View Insight</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = actionMenu.user;
              setActionMenu(null);
              setDocumentsModalUser(target);
            }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-indigo-500/10 hover:text-indigo-600 transition-colors text-left cursor-pointer"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>Documents</span>
          </button>

          {canEdit && !actionMenu.isSelf && (
            <button
              type="button"
              onClick={() => {
                const target = actionMenu.user;
                setActionMenu(null);
                handleEditUser(target);
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent/10 transition-colors text-left cursor-pointer"
            >
              <Edit className="w-4 h-4 shrink-0" />
              <span>Modify</span>
            </button>
          )}

          {canEdit && !actionMenu.isSelf && (
            <button
              type="button"
              onClick={() => {
                const target = actionMenu.user;
                setActionMenu(null);
                handleOpenPasswordModal(target);
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-amber-500/10 hover:text-amber-600 transition-colors text-left cursor-pointer"
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>Change Password</span>
            </button>
          )}

          {canManageSchedule && (
            <button
              type="button"
              onClick={() => {
                const target = actionMenu.user;
                setActionMenu(null);
                handleResetIndividualRoster(target);
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium text-foreground hover:bg-primary/10 hover:text-primary transition-colors text-left cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>Reset Roster</span>
            </button>
          )}

          {canDelete && !actionMenu.isSelf && (
            <>
              <div className="my-1 h-px bg-border/60" />
              <button
                type="button"
                onClick={() => {
                  const target = actionMenu.user;
                  setActionMenu(null);
                  handleToggleStatus(target);
                }}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 text-sm font-medium transition-colors text-left cursor-pointer",
                  actionMenu.user.isActive
                    ? "text-warning hover:bg-warning/10"
                    : "text-success hover:bg-success/10"
                )}
              >
                {actionMenu.user.isActive ? (
                  <>
                    <UserX className="w-4 h-4 shrink-0" />
                    <span>Deactivate User</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-4 h-4 shrink-0" />
                    <span>Activate User</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default UserList;
