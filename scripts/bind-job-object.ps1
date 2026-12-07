param(
    [Parameter(Mandatory=$true)]
    [int]$ParentPid,
    [Parameter(Mandatory=$true)]
    [int]$ChildPid
)

$source = @"
using System;
using System.Runtime.InteropServices;

public static class Win32Job {
    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint processAccess, bool bInheritHandle, int processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct IO_COUNTERS {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryLimit;
        public UIntPtr PeakJobMemoryLimit;
    }

    public const int JobObjectExtendedLimitInformation = 9;
    public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    public const uint PROCESS_ALL_ACCESS = 0x1F0FFF;

    public static IntPtr CreateKillOnCloseJob() {
        IntPtr hJob = CreateJobObject(IntPtr.Zero, null);
        if (hJob == IntPtr.Zero) return IntPtr.Zero;

        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr pInfo = Marshal.AllocHGlobal(length);
        Marshal.StructureToPtr(info, pInfo, false);

        bool success = SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, pInfo, (uint)length);
        Marshal.FreeHGlobal(pInfo);

        if (!success) {
            CloseHandle(hJob);
            return IntPtr.Zero;
        }
        return hJob;
    }

    public static bool AddProcessToJob(IntPtr hJob, int pid) {
        IntPtr hProcess = OpenProcess(PROCESS_ALL_ACCESS, false, pid);
        if (hProcess == IntPtr.Zero) return false;
        bool res = AssignProcessToJobObject(hJob, hProcess);
        CloseHandle(hProcess);
        return res;
    }
}
"@

try {
    Add-Type -TypeDefinition $source
    $job = [Win32Job]::CreateKillOnCloseJob()
    if ($job -ne [IntPtr]::Zero) {
        $assigned = [Win32Job]::AddProcessToJob($job, $ChildPid)
        if ($assigned) {
            Write-Output "BOUND:$ChildPid:TO_PARENT:$ParentPid"
            # Kernel-level wait on the parent process without busy-polling
            try {
                Wait-Process -Id $ParentPid -ErrorAction SilentlyContinue
            } catch {}
        }
        [Win32Job]::CloseHandle($job)
    }
} catch {
    # Non-blocking fallback
}
