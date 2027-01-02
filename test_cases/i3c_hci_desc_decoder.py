#!/usr/bin/env python3
"""
MIPI I3C HCI v1.0 Section 8 Data Structures Decoder.

Specification Reference:
  MIPI I3C Host Controller Interface (HCI) Specification v1.0 — Section 8 Data Structures
  - Section 8.1   dat  : Device Address Table Entry (8 Bytes / 2 DWORDs, Table 78)
  - Section 8.2   dct  : Device Characteristic Table Entry (16 Bytes / 4 DWORDs, Table 79)
  - Section 8.3.1 buf  : Data Buffer / Scatter-Gather Descriptor (12 Bytes / 3 DWORDs, Table 80)
  - Section 8.3/4 cmd  : Transfer / Command Descriptor (20 Bytes / 5 DWORDs, Tables 80..90)
  - Section 8.5   resp : Response Descriptor (4 Bytes / 1 DWORD, Table 91)
  - Section 8.6   ibi  : IBI Status Descriptor (4 Bytes / 1 DWORD, Table 92)

Usage:
  Descriptor type MUST be specified before the hex data:
    python3 i3c_hci_desc_decoder.py cmd 101_5188_4000_0000_0000_0007_c883_c061
    python3 i3c_hci_desc_decoder.py dat 0x0008_9030 0x0000_0000
    python3 i3c_hci_desc_decoder.py dct 0x1122_3344 0x0000_5566 0x0000_0622 0x0000_0008
    python3 i3c_hci_desc_decoder.py resp 0x0200_0010
    python3 i3c_hci_desc_decoder.py ibi 0x0301_1104
    python3 i3c_hci_desc_decoder.py   # Interactive REPL mode (i3c-hci>)

Over-length Input Handling:
  - Format 1 (space-separated beats): LEFT is low-order beat, RIGHT is high-order beat
    (within each beat MSB is left, LSB is right). Auto-truncates to low N valid bytes.
  - Format 2 (single wide hex string): MSB on left, LSB on right. Auto-truncates to
    rightmost N valid bytes.
"""

import argparse
import json
import re
import shlex
import shutil
import sys
from typing import Any, Dict, List, Optional, Tuple


# ---------------------------------------------------------------------------
# Descriptor Type Registry (MIPI I3C HCI v1.0 Section 8)
# ---------------------------------------------------------------------------

DESC_TYPE_SPECS: Dict[str, Dict[str, Any]] = {
    "cmd": {
        "canonical": "cmd",
        "size_bytes": 20,
        "label": "Transfer / Command Descriptor (20B, Sections 8.3 & 8.4)",
        "aliases": ["cmd", "xfer", "command"],
    },
    "dat": {
        "canonical": "dat",
        "size_bytes": 8,
        "label": "Device Address Table Entry (8B, Section 8.1 Table 78)",
        "aliases": ["dat"],
    },
    "dct": {
        "canonical": "dct",
        "size_bytes": 16,
        "label": "Device Characteristic Table Entry (16B, Section 8.2 Table 79)",
        "aliases": ["dct"],
    },
    "resp": {
        "canonical": "resp",
        "size_bytes": 4,
        "label": "Response Descriptor (4B, Section 8.5 Table 91)",
        "aliases": ["resp", "response"],
    },
    "ibi": {
        "canonical": "ibi",
        "size_bytes": 4,
        "label": "IBI Status Descriptor (4B, Section 8.6 Table 92)",
        "aliases": ["ibi", "ibists", "ibi_status"],
    },
    "buf": {
        "canonical": "buf",
        "size_bytes": 12,
        "label": "Data Buffer Descriptor (12B, Section 8.3.1 Table 80)",
        "aliases": ["buf", "dbd", "buffer", "sg"],
    },
}

TYPE_ALIAS_MAP: Dict[str, str] = {
    alias: spec["canonical"]
    for spec in DESC_TYPE_SPECS.values()
    for alias in spec["aliases"]
}


# ---------------------------------------------------------------------------
# Official MIPI I3C HCI v1.0 & I3C Basic v1.1.1 Lookup Tables
# ---------------------------------------------------------------------------

CMD_ATTR_MAP = {
    0x0: ("XFER", "Regular Data Transfer (常规数据传输)"),
    0x1: ("IMMED_DATA_XFER", "Immediate Data Transfer (立即数写传输, 0~4 Bytes)"),
    0x2: ("ADDR_ASSGN_CMD", "Address Assignment Command (动态地址分配命令)"),
    0x3: ("WWR_COMBO_XFER", "Combo Transfer: Write + Write/Read (组合传输)"),
    0x4: ("RESERVED", "Reserved (保留/非法)"),
    0x5: ("RESERVED", "Reserved (保留/非法)"),
    0x6: ("RESERVED", "Reserved (保留/非法)"),
    0x7: ("INTERNAL_CONTROL", "Internal Control Command (控制器内部控制命令)"),
}

I3C_MODE_MAP = {
    0x0: ("I3C SDR0", "标准 SDR 最高速率 (fSCL Max 12.5 MHz)"),
    0x1: ("I3C SDR1", "8 MHz 持续速率"),
    0x2: ("I3C SDR2", "6 MHz 持续速率"),
    0x3: ("I3C SDR3", "4 MHz 持续速率"),
    0x4: ("I3C SDR4", "2 MHz 持续速率"),
    0x5: ("I3C HDR-TS", "HDR Ternary 模式 (TSP/TSL 由 I2C_SLAVE_PRESENT 决定)"),
    0x6: ("I3C HDR-DDR", "HDR Double Data Rate 双倍速率模式"),
    0x7: ("RESERVED", "保留/非法"),
}

I2C_MODE_MAP = {
    0x0: ("I2C Fm", "Legacy I2C Fast-mode (400 kHz)"),
    0x1: ("I2C Fm+", "Legacy I2C Fast-mode Plus (1 MHz)"),
    0x2: ("I2C UDR1", "用户自定义速率 1"),
    0x3: ("I2C UDR2", "用户自定义速率 2"),
    0x4: ("I2C UDR3", "用户自定义速率 3"),
    0x5: ("RESERVED", "保留/非法"),
    0x6: ("RESERVED", "保留/非法"),
    0x7: ("RESERVED", "保留/非法"),
}

CCC_TABLE = {
    # Broadcast CCCs (0x00 - 0x7F)
    0x00: ("ENEC", "Broadcast", "Enable Events Command (广播使能事件)"),
    0x01: ("DISEC", "Broadcast", "Disable Events Command (广播禁用事件)"),
    0x02: ("ENTAS0", "Broadcast", "Enter Activity State 0 (广播进入活动态 0)"),
    0x03: ("ENTAS1", "Broadcast", "Enter Activity State 1 (广播进入活动态 1)"),
    0x04: ("ENTAS2", "Broadcast", "Enter Activity State 2 (广播进入活动态 2)"),
    0x05: ("ENTAS3", "Broadcast", "Enter Activity State 3 (广播进入活动态 3)"),
    0x06: ("RSTDAA", "Broadcast", "Reset Dynamic Address Assignment (广播复位动态地址)"),
    0x07: ("ENTDAA", "Broadcast", "Enter Dynamic Address Assignment (广播进入动态地址分配)"),
    0x08: ("DEFTGTS", "Broadcast", "Define List of Targets (广播下发目标设备表)"),
    0x09: ("SETMWL", "Broadcast", "Set Max Write Length (广播设置最大写长度)"),
    0x0A: ("SETMRL", "Broadcast", "Set Max Read Length (广播设置最大读长度)"),
    0x0B: ("ENTTM", "Broadcast", "Enter Test Mode (广播进入测试模式)"),
    0x0C: ("SETBUSCON", "Broadcast", "Set Bus Context (广播设置总线上下文)"),
    0x12: ("ENDXFER", "Broadcast", "Data Transfer Ending Procedure Control (广播传输结束控制)"),
    0x20: ("ENTHDR0", "Broadcast", "Enter HDR Mode 0 - DDR (广播进入 HDR-DDR)"),
    0x21: ("ENTHDR1", "Broadcast", "Enter HDR Mode 1 - TSP (广播进入 HDR-TSP)"),
    0x22: ("ENTHDR2", "Broadcast", "Enter HDR Mode 2 - TSL (广播进入 HDR-TSL)"),
    0x23: ("ENTHDR3", "Broadcast", "Enter HDR Mode 3 - BT (广播进入 HDR-BT)"),
    0x24: ("ENTHDR4", "Broadcast", "Enter HDR Mode 4 (广播进入 HDR4)"),
    0x25: ("ENTHDR5", "Broadcast", "Enter HDR Mode 5 (广播进入 HDR5)"),
    0x26: ("ENTHDR6", "Broadcast", "Enter HDR Mode 6 (广播进入 HDR6)"),
    0x27: ("ENTHDR7", "Broadcast", "Enter HDR Mode 7 (广播进入 HDR7)"),
    0x28: ("SETXTIME", "Broadcast", "Exchange Timing Information (广播定时信息交换)"),
    0x29: ("SETAASA", "Broadcast", "Set All Addresses to Static Address (广播所有设备动态地址设为静态地址)"),
    0x2A: ("RSTACT", "Broadcast", "Target Reset Action (广播配置从机复位动作)"),
    0x2B: ("DEFGRPA", "Broadcast", "Define List of Group Address (广播定义组地址表)"),
    0x2C: ("RSTGRPA", "Broadcast", "Reset Group Address(es) (广播复位组地址)"),
    0x2D: ("MLANE", "Broadcast", "Multi-Lane Data Transfer Control (广播多通道传输控制)"),
    # Direct CCCs (0x80 - 0xFF)
    0x80: ("ENEC", "Direct", "Enable Events Command (定向使能事件)"),
    0x81: ("DISEC", "Direct", "Disable Events Command (定向禁用事件)"),
    0x82: ("ENTAS0", "Direct", "Enter Activity State 0 (定向进入活动态 0)"),
    0x83: ("ENTAS1", "Direct", "Enter Activity State 1 (定向进入活动态 1)"),
    0x84: ("ENTAS2", "Direct", "Enter Activity State 2 (定向进入活动态 2)"),
    0x85: ("ENTAS3", "Direct", "Enter Activity State 3 (定向进入活动态 3)"),
    0x86: ("RSTDAA", "Direct", "Reset Dynamic Address Assignment (定向复位动态地址, v1.1已废弃)"),
    0x87: ("SETDASA", "Direct", "Set Dynamic Address from Static Address (定向静态地址转动态地址)"),
    0x88: ("SETNEWDA", "Direct", "Set New Dynamic Address (定向修改动态地址)"),
    0x89: ("SETMWL", "Direct", "Set Max Write Length (定向设置最大写长度)"),
    0x8A: ("SETMRL", "Direct", "Set Max Read Length (定向设置最大读长度)"),
    0x8B: ("GETMWL", "Direct", "Get Max Write Length (定向读取最大写长度)"),
    0x8C: ("GETMRL", "Direct", "Get Max Read Length (定向读取最大读长度)"),
    0x8D: ("GETPID", "Direct", "Get Provisioned ID (定向读取 48-bit PID)"),
    0x8E: ("GETBCR", "Direct", "Get Bus Characteristics Register (定向读取 BCR)"),
    0x8F: ("GETDCR", "Direct", "Get Device Characteristics Register (定向读取 DCR)"),
    0x90: ("GETSTATUS", "Direct", "Get Device Status (定向读取设备状态)"),
    0x91: ("GETACCCR", "Direct", "Get Accept Controller Role (定向请求交接主控权)"),
    0x92: ("ENDXFER", "Direct", "Data Transfer Ending Procedure Control (定向传输结束控制)"),
    0x93: ("SETBRGTGT", "Direct", "Set Bridge Targets (定向配置桥接从机)"),
    0x94: ("GETMXDS", "Direct", "Get Max Data Speed (定向读取最大数据速率)"),
    0x95: ("GETCAPS", "Direct", "Get Optional Feature Capabilities (定向读取能力寄存器)"),
    0x96: ("SETROUTE", "Direct", "Set Route (定向路由设置)"),
    0x97: ("D2DXFER", "Direct", "Device to Device(s) Tunneling Control (定向点对点隧道控制)"),
    0x98: ("SETXTIME", "Direct", "Exchange Timing Information (定向定时信息交换)"),
    0x99: ("GETXTIME", "Direct", "Get Exchange Timing Information (定向读取定时信息)"),
    0x9A: ("RSTACT", "Direct", "Target Reset Action (定向配置/读取从机复位动作)"),
    0x9B: ("SETGRPA", "Direct", "Set Group Address (定向分配组地址)"),
    0x9C: ("RSTGRPA", "Direct", "Reset Group Address (定向复位组地址)"),
    0x9D: ("MLANE", "Direct", "Multi-Lane Data Transfer Control (定向多通道传输控制)"),
}

DLP_MAP = {
    0: ("NO", "不在第一阶段发送 Data Length"),
    1: ("FIRST", "第一阶段先发 Data Length，再发 Offset"),
    2: ("SECOND", "第一阶段先发 Offset，再发 Data Length"),
    3: ("RESERVED", "保留/非法值"),
}

MIPI_IC_CMD_MAP = {
    0x0: ("NoOp", "空操作 (与前后命令严格保序)"),
    0x1: ("Lock/Unlock", "锁定或解锁 DMA Ring Bundle 独占调度"),
    0x2: ("Include 7E (IBA)", "运行时动态开启或关闭 7'h7E 广播地址头 (IBA_INCLUDE)"),
    0x3: ("Device Context Update", "更新设备上下文 (DCT / Device Context)"),
}

DEV_CTX_OP_MAP = {
    0x0: "Add (添加设备上下文项)",
    0x1: "Remove (移除设备上下文项)",
    0x2: "Change (修改设备上下文项)",
    0x3: "Reserved (保留)",
}

RESP_ERR_STATUS_MAP = {
    0x0: ("SUCCESS", "传输成功，无错误"),
    0x1: ("CRC", "CRC 校验错误 (HDR 读)"),
    0x2: ("PARITY", "奇偶校验错误 (HDR 读)"),
    0x3: ("FRAME", "帧格式错误 (HDR Preamble / CRC Token 错误)"),
    0x4: ("ADDR_HEADER", "7'h7E 广播地址头被 NACK (Error Type CE2)"),
    0x5: ("NACK", "目标地址 NACK 或动态地址分配 (DAA) NACK"),
    0x6: ("OVL", "接收缓冲区上溢 (RX Overflow) 或发送缓冲区下溢 (TX Underflow)"),
    0x7: ("RESERVED", "保留错误码"),
    0x8: ("ABORTED", "传输被中止 (HC_CONTROL.ABORT 或 RH_CONTROL.ABORT)"),
    0x9: ("I2C_WR_DATA_NACK", "Legacy I2C 写数据阶段收到从机 NACK"),
    0xA: ("NOT_SUPPORTED", "主机控制器不支持该命令或描述符参数非法"),
    0xB: ("RESERVED", "保留错误码"),
    0xC: ("RESERVED", "保留错误码"),
    0xD: ("RESERVED", "保留错误码"),
    0xE: ("RESERVED", "保留错误码"),
    0xF: ("RESERVED", "保留错误码"),
}

BCR_ROLE_MAP = {
    0: "I3C Target (纯从机)",
    1: "I3C Secondary Controller (次主控)",
    2: "Reserved (保留)",
    3: "Reserved (保留)",
}


# ---------------------------------------------------------------------------
# Bit Manipulation & Formatting Helpers
# ---------------------------------------------------------------------------

def bits(val: int, hi: int, lo: int) -> int:
    return (val >> lo) & ((1 << (hi - lo + 1)) - 1)


def odd_parity_bit(val: int, width: int) -> int:
    """Return 1-bit odd parity (~^val[width-1:0]) so total 1s including parity is odd."""
    mask = (1 << width) - 1
    return 1 - (bin(val & mask).count("1") % 2)


def odd_parity_tbit(byte_val: int) -> int:
    """MIPI I3C SDR Controller-to-Target T-bit: odd parity of the 8-bit byte (~^byte)."""
    return odd_parity_bit(byte_val, 8)


def fmt_sdr_tx_bytes(byte_list: List[int]) -> str:
    return " + ".join(f"0x{b:02X} + T({odd_parity_tbit(b)})" for b in byte_list)


def fmt_i2c_tx_bytes(byte_list: List[int]) -> str:
    return " + ".join(f"0x{b:02X} + ACK" for b in byte_list)


def fmt_data_phase(data_len: int, rnw: int, i2c_mode: bool) -> str:
    if data_len == 0:
        return ""
    if i2c_mode:
        if rnw:
            if data_len == 1:
                return "Data(1B) + NACK"
            return f"[Data + ACK] x {data_len - 1} + Data + NACK"
        return f"[Data + ACK] x {data_len}"
    if rnw:
        return f"[Data + T(EoD: 1=续/0=结)] x {data_len}"
    return f"[Data + T(Par)] x {data_len}"


def fmt_hex32(val: int) -> str:
    s = f"{val & 0xFFFFFFFF:08X}"
    return f"0x{s[:4]}_{s[4:]}"


def fmt_hex48(val: int) -> str:
    s = f"{val & 0xFFFFFFFFFFFF:012X}"
    return f"0x{s[0:4]}_{s[4:8]}_{s[8:12]}"


def fmt_hex64(val: int) -> str:
    s = f"{val & 0xFFFFFFFFFFFFFFFF:016X}"
    return f"0x{s[0:4]}_{s[4:8]}_{s[8:12]}_{s[12:16]}"


def describe_ccc(code: int) -> str:
    if code in CCC_TABLE:
        name, scope, desc = CCC_TABLE[code]
        return f"{name} [{scope}] - {desc}"
    if 0x61 <= code <= 0x7F:
        return f"Vendor/MIPI Extended Broadcast CCC (0x{code:02X})"
    if 0xE0 <= code <= 0xFE:
        return f"Vendor/MIPI Extended Direct CCC (0x{code:02X})"
    scope = "Broadcast" if code < 0x80 else "Direct"
    return f"Unknown/Reserved {scope} CCC (0x{code:02X})"


def describe_hdr_cmd(code: int) -> str:
    if code & 0x80:
        return f"HDR Read Command Code 0x{code:02X} (bit7=1 Read, 7-bit code=0x{code & 0x7F:02X})"
    return f"HDR Write Command Code 0x{code:02X} (bit7=0 Write, 7-bit code=0x{code & 0x7F:02X})"


def decode_enec_disec_byte(byte_val: int, is_disec: bool) -> Tuple[str, List[str]]:
    """Decode MIPI I3C Table 18/19 ENEC/DISEC event mask byte."""
    pfx = "DIS" if is_disec else "EN"
    b_int = bits(byte_val, 0, 0)
    b_cr = bits(byte_val, 1, 1)
    b_r2 = bits(byte_val, 2, 2)
    b_hj = bits(byte_val, 3, 3)
    b_r74 = bits(byte_val, 7, 4)
    parts = [
        f"{pfx}INT={b_int}",
        f"{pfx}CR={b_cr}",
        f"Reserved[2]={b_r2}",
        f"{pfx}HJ={b_hj}",
    ]
    warns: List[str] = []
    if b_r2:
        warns.append(
            f"{'DISEC' if is_disec else 'ENEC'} 事件字节 0x{byte_val:02X} 的 Bit[2] 为 MIPI 规范保留位 (Reserved)，"
            f"若意图全使能/全禁用三类事件 (INT/CR/HJ)，正确掩码应为 0x0B 而非 0x07。"
        )
    if b_r74:
        warns.append(
            f"{'DISEC' if is_disec else 'ENEC'} 事件字节 0x{byte_val:02X} 的 Bit[7:4] 保留位非零 (0x{b_r74:X})。"
        )
    return ", ".join(parts), warns


def format_da_with_parity(raw8: int) -> Tuple[str, Optional[str]]:
    """Decode 8-bit {Parity[7], DA[6:0]} field and validate odd parity."""
    par = bits(raw8, 7, 7)
    da7 = bits(raw8, 6, 0)
    if raw8 == 0:
        return "0x00 (未分配动态地址 / DA=0)", None
    exp_par = odd_parity_bit(da7, 7)
    if par == exp_par:
        return f"7'h{da7:02X} (Par={par}, 奇校验正确)", None
    return (
        f"7'h{da7:02X} (Par={par}, 奇校验错误! 期望 Par={exp_par} -> 0x{(exp_par << 7) | da7:02X})",
        f"DYNAMIC_ADDRESS 0x{raw8:02X} (7'h{da7:02X}) 奇校验位 Par={par} 与期望值 {exp_par} 不符（期望编码 0x{(exp_par << 7) | da7:02X}）。",
    )


# ---------------------------------------------------------------------------
# Generic Input Parser (4B / 8B / 12B / 16B / 20B with >NB Low-Valid Truncation)
# ---------------------------------------------------------------------------

def _normalize_token_hex(raw_tok: str, pad_leading_group: bool, raw_concat: bool) -> Tuple[str, bool]:
    m_v = re.fullmatch(r"(?:\d+'[hH])([0-9a-fA-F_]+)", raw_tok)
    body = m_v.group(1) if m_v else re.sub(r"^0[xX]", "", raw_tok)

    groups = [g for g in body.split("_") if g != ""]
    if not groups or any(not re.fullmatch(r"[0-9a-fA-F]+", g) for g in groups):
        raise ValueError(f"无法解析的十六进制字段: '{raw_tok}'")

    padded_any = False
    if not raw_concat and len(groups) >= 2:
        four_digit_cnt = sum(1 for g in groups if len(g) == 4)
        if four_digit_cnt >= len(groups) // 2 and all(len(g) <= 4 for g in groups):
            norm_groups: List[str] = []
            for idx, g in enumerate(groups):
                if len(g) < 4 and (idx > 0 or pad_leading_group):
                    norm_groups.append(g.zfill(4))
                    padded_any = True
                else:
                    norm_groups.append(g)
            return "".join(norm_groups), padded_any

    return "".join(groups), False


def _infer_beat_hex_width(max_hex_len: int) -> int:
    for standard in (8, 16, 32, 64, 128):
        if max_hex_len <= standard:
            return standard
    return ((max_hex_len + 7) // 8) * 8


def _parse_continuous_hex(
    hex_body: str,
    target_bytes: int,
    order: str,
    src_label: str,
) -> Tuple[List[int], int, str]:
    target_dw = target_bytes // 4
    target_hex = target_bytes * 2
    orig_len = len(hex_body)
    trunc_info = ""

    if orig_len > target_hex:
        if order in ("dw0-first", "bytes-le"):
            dropped = hex_body[target_hex:]
            used_hex = hex_body[:target_hex]
            trunc_info = (
                f"；输入共 {orig_len} hex ({orig_len * 4}b / {orig_len / 2:.1f}B) > {target_bytes}B，"
                f"已截取低地址前 {target_bytes}B，舍弃末尾 0x{dropped}"
            )
        else:
            dropped = hex_body[:-target_hex]
            used_hex = hex_body[-target_hex:]
            trunc_info = (
                f"；输入共 {orig_len} hex ({orig_len * 4}b / {orig_len / 2:.1f}B) > {target_bytes}B，"
                f"已截取低有效 {target_bytes}B ([{target_bytes * 8 - 1}:0])，舍弃高位 0x{dropped}"
            )
    else:
        used_hex = hex_body.zfill(target_hex)
        if orig_len < target_hex:
            trunc_info = (
                f"；输入共 {orig_len} hex ({orig_len * 4}b)，高位已按 0 补齐至 {target_bytes}B ({target_bytes * 8}b)"
            )

    if order == "bytes-le":
        raw_bytes = bytes.fromhex(used_hex)
        dwords = [int.from_bytes(raw_bytes[i * 4:(i + 1) * 4], "little") for i in range(target_dw)]
        return dwords, target_bytes, f"{src_label} ({target_bytes}B 字节流小端解析 bytes-le{trunc_info})"
    if order == "bytes-be":
        raw_bytes = bytes.fromhex(used_hex)
        dwords = [int.from_bytes(raw_bytes[i * 4:(i + 1) * 4], "big") for i in range(target_dw)]
        return dwords, target_bytes, f"{src_label} ({target_bytes}B 字节流大端解析 bytes-be{trunc_info})"
    if order == "dw0-first":
        dwords = [int(used_hex[i * 8:(i + 1) * 8], 16) for i in range(target_dw)]
        return dwords, target_bytes, f"{src_label} ({target_bytes}B 顺序拼接: DW0..DW{target_dw - 1}{trunc_info})"

    chunks = [int(used_hex[i * 8:(i + 1) * 8], 16) for i in range(target_dw)]
    dwords = list(reversed(chunks))
    dw_label = f"DW{target_dw - 1}..DW0" if target_dw > 1 else "DW0"
    return dwords, target_bytes, f"{src_label} ({target_bytes}B MSB-first: {dw_label}{trunc_info})"


def parse_descriptor_input(
    raw_text: str,
    target_bytes: int = 20,
    order: str = "auto",
    raw_concat: bool = False,
    allow_partial_cmd: bool = False,
) -> Tuple[List[int], int, str]:
    """
    Parse user input into `target_bytes // 4` DWORDs [DW0, ..., DW_{N-1}].

    Supports:
      - Format 1: Space-separated beats (LEFT=low beat, RIGHT=high beat by default)
      - Format 2: Single continuous hex string (MSB-left / LSB-right by default)
      - Exact N DWORDs (low-to-high by default)
      - >= target_bytes individual 8-bit hex bytes (little-endian by default)
      - Verilog N'h... literals
    If input exceeds target_bytes, keeps the low valid `target_bytes`.
    """
    text = raw_text.strip()
    if not text:
        raise ValueError(f"输入为空，请提供 {target_bytes} 字节的十六进制数据。")

    target_dw = target_bytes // 4
    if order == "high-first":
        order = "dw4-first"
    elif order == "low-first":
        order = "dw0-first"

    # Single Verilog literal like 160'h... / 128'h... / 64'h... / 32'h...
    verilog_match = re.fullmatch(r"\s*(\d+)'[hH]([0-9a-fA-F_]+)\s*", text)
    if verilog_match:
        bit_width = int(verilog_match.group(1))
        hex_body, padded = _normalize_token_hex(text.strip(), pad_leading_group=False, raw_concat=raw_concat)
        eff_order = "dw4-first" if order == "auto" else order
        return _parse_continuous_hex(
            hex_body,
            target_bytes,
            eff_order,
            f"Verilog {bit_width}'h 字面量" + (" (已自动补齐 4 位分组前导 0)" if padded else ""),
        )

    raw_tokens = [t for t in re.split(r"[\s,;\[\]\(\)]+", text) if t]
    plain_tokens: List[Tuple[str, int]] = []
    for tok in raw_tokens:
        h, _ = _normalize_token_hex(tok, pad_leading_group=False, raw_concat=True)
        plain_tokens.append((h, int(h, 16)))

    # Case 1: Single continuous hex string
    if len(raw_tokens) == 1:
        hex_body, padded = _normalize_token_hex(raw_tokens[0], pad_leading_group=False, raw_concat=raw_concat)
        pad_tag = " (已对 4 位下划线分组补齐省略的前导 0)" if padded else ""
        if allow_partial_cmd and target_bytes == 20:
            if len(hex_body) <= 8:
                val = int(hex_body, 16)
                return [val & 0xFFFFFFFF, 0, 0, 0, 0], 4, "单 DWORD (4B, 仅 DW0；DW1..DW4 按 0 补齐)"
            if len(hex_body) <= 16:
                hex_16 = hex_body.zfill(16)
                eff_order = "dw4-first" if order == "auto" else order
                if eff_order == "dw0-first":
                    dw0, dw1 = int(hex_16[0:8], 16), int(hex_16[8:16], 16)
                    note = f"8B 连续十六进制 (DW0_DW1；DW2..DW4 按 0 补齐){pad_tag}"
                elif eff_order == "bytes-le":
                    b = bytes.fromhex(hex_16)
                    dw0, dw1 = int.from_bytes(b[0:4], "little"), int.from_bytes(b[4:8], "little")
                    note = f"8B 内存小端字节流 (bytes-le；DW2..DW4 按 0 补齐){pad_tag}"
                else:
                    dw1, dw0 = int(hex_16[0:8], 16), int(hex_16[8:16], 16)
                    note = f"8B 连续十六进制 (MSB-first: DW1_DW0；DW2..DW4 按 0 补齐){pad_tag}"
                return [dw0, dw1, 0, 0, 0], 8, note
        eff_order = "dw4-first" if order == "auto" else order
        return _parse_continuous_hex(hex_body, target_bytes, eff_order, f"连续十六进制串{pad_tag}")

    # Case 2: >= target_bytes individual 8-bit hex bytes (e.g., "92 03 03 c4 ...")
    if len(plain_tokens) >= target_bytes and all(len(h) <= 2 for h, _ in plain_tokens):
        raw_bytes = bytes(v for _, v in plain_tokens)
        trunc_note = ""
        if len(raw_bytes) > target_bytes:
            if order == "bytes-be":
                dropped = raw_bytes[:-target_bytes]
                raw_bytes = raw_bytes[-target_bytes:]
                trunc_note = f"，超长共 {len(plain_tokens)}B -> 截取低位(右侧) {target_bytes}B，舍弃高位 {len(dropped)}B"
            else:
                dropped = raw_bytes[target_bytes:]
                raw_bytes = raw_bytes[:target_bytes]
                trunc_note = f"，超长共 {len(plain_tokens)}B -> 截取低地址(前) {target_bytes}B，舍弃高地址 {len(dropped)}B"
        endian = "big" if order == "bytes-be" else "little"
        dwords = [int.from_bytes(raw_bytes[i * 4:(i + 1) * 4], endian) for i in range(target_dw)]
        return dwords, target_bytes, f"字节序列 ({'小端 DWORD' if endian == 'little' else '大端 DWORD'}{trunc_note})"

    # Case 3: Exact target_dw x 32-bit DWORDs (e.g., 5 DW for cmd, 4 DW for dct, 2 DW for dat)
    if len(plain_tokens) == target_dw and all(len(h) <= 8 for h, _ in plain_tokens):
        dwords = [v & 0xFFFFFFFF for _, v in plain_tokens]
        if order == "dw4-first":
            dwords = list(reversed(dwords))
            return dwords, target_bytes, f"{target_dw} x 32-bit DWORD (逆序 DW{target_dw - 1}..DW0)"
        return dwords, target_bytes, f"{target_dw} x 32-bit DWORD (内存顺序 DW0..DW{target_dw - 1})"

    # Case 4: Partial 2 DWORDs for 20B cmd (8B PIO Command Descriptor)
    if allow_partial_cmd and target_bytes == 20 and len(plain_tokens) == 2 and all(len(h) <= 8 for h, _ in plain_tokens):
        dwords = [plain_tokens[0][1], plain_tokens[1][1], 0, 0, 0]
        if order == "dw4-first":
            dwords[0], dwords[1] = dwords[1], dwords[0]
            return dwords, 8, "2 x 32-bit DWORD (DW1, DW0；DW2..DW4 按 0 补齐)"
        return dwords, 8, "2 x 32-bit DWORD (PIO 8B 命令描述符 DW0, DW1；DW2..DW4 按 0 补齐)"

    # Case 5: Exact target_dw * 2 x 16-bit halfwords (when each token <= 4 hex)
    if len(plain_tokens) == target_dw * 2 and target_dw >= 2 and all(len(h) <= 4 for h, _ in plain_tokens):
        if order == "bytes-le":
            raw_bytes = b"".join(v.to_bytes(2, "little") for _, v in plain_tokens)
            dwords = [int.from_bytes(raw_bytes[i * 4:(i + 1) * 4], "little") for i in range(target_dw)]
            return dwords, target_bytes, f"{target_dw * 2} x 16-bit 半字 (小端)"
        dwords = [((plain_tokens[i * 2][1] << 16) | plain_tokens[i * 2 + 1][1]) for i in range(target_dw)]
        return dwords, target_bytes, f"{target_dw * 2} x 16-bit 半字 (按 DWORD 高低拼接 DW0..DW{target_dw - 1})"

    # Case 6: Space-separated multi-beat hex input (Format 1: "<low_beat> <high_beat> ...", or >target_dw DWORDs)
    high_on_left = (order == "dw4-first")
    norm_parts: List[str] = []
    padded_any = False

    if raw_concat:
        norm_parts = [h for h, _ in plain_tokens]
    else:
        prelim: List[str] = []
        for tok in raw_tokens:
            h, p = _normalize_token_hex(tok, pad_leading_group=True, raw_concat=False)
            prelim.append(h)
            padded_any = padded_any or p
        beat_hex_w = _infer_beat_hex_width(max(len(h) for h in prelim))
        msb_idx = 0 if high_on_left else (len(prelim) - 1)
        for idx, h in enumerate(prelim):
            if idx != msb_idx and len(h) < beat_hex_w:
                h = h.zfill(beat_hex_w)
                padded_any = True
            norm_parts.append(h)

    if high_on_left:
        combined_hex = "".join(norm_parts)
        dir_label = "高位在左/低位在右"
    else:
        combined_hex = "".join(reversed(norm_parts))
        dir_label = "低位段在左/高位段在右 (按 {高段, 低段} 拼接)"

    pad_tag = " (已按段宽补齐省略的前导 0)" if padded_any else ""
    eff_order = order if order in ("bytes-le", "bytes-be") else "dw4-first"
    return _parse_continuous_hex(
        combined_hex,
        target_bytes,
        eff_order,
        f"多段拼接 ({len(raw_tokens)} 段, {dir_label}){pad_tag}",
    )


# ---------------------------------------------------------------------------
# Section 8.3 & 8.4: Transfer / Command Descriptor (20 Bytes)
# ---------------------------------------------------------------------------

def _build_data_buffer_fields(dw_flags: int, dw_ptr_lo: int, dw_ptr_hi: int, base_dw_idx: int) -> Tuple[List[Dict[str, str]], List[str], Dict[str, Any]]:
    blp = bits(dw_flags, 31, 31)
    ioc = bits(dw_flags, 30, 30)
    buf_rsvd = bits(dw_flags, 29, 16)
    block_size = bits(dw_flags, 15, 0)
    buf_ptr = ((dw_ptr_hi & 0xFFFFFFFF) << 32) | (dw_ptr_lo & 0xFFFFFFFF)

    d0 = f"DW{base_dw_idx}"
    d1 = f"DW{base_dw_idx + 1}"
    d2 = f"DW{base_dw_idx + 2}"
    warns: List[str] = []
    if buf_rsvd != 0:
        warns.append(f"{d0}[29:16] Data Buffer RESERVED 位非零 (0x{buf_rsvd:04X})。")

    fields = [
        {
            "bits": f"{d0}[31]",
            "field": "BLP",
            "raw": str(blp),
            "meaning": "LIST (1: BUFFER_PTR 指向 Scatter-Gather 缓冲描述符数组)" if blp else "BUFFER (0: BUFFER_PTR 直接指向连续物理内存缓冲区)",
        },
        {
            "bits": f"{d0}[30]",
            "field": "IOC",
            "raw": str(ioc),
            "meaning": "1: 传输完成后触发 Ring TRANSFER_COMPLETION 中断" if ioc else "0: 传输完成时不因本条描述符单独触发完成中断",
        },
        {
            "bits": f"{d0}[29:16]",
            "field": "RESERVED",
            "raw": f"0x{buf_rsvd:04X}",
            "meaning": "保留位 (应为 0)" if buf_rsvd == 0 else "保留位 (非零告警)",
        },
        {
            "bits": f"{d0}[15:0]",
            "field": "LIST_SIZE" if blp else "BLOCK_SIZE",
            "raw": f"{block_size} (0x{block_size:04X})",
            "meaning": (
                f"Scatter-Gather 链表表项数量: {block_size} 项 (每项 12 Bytes)"
                if blp
                else f"连续物理数据缓冲区大小: {block_size} Bytes"
            ),
        },
        {
            "bits": f"{d1}[31:0]",
            "field": "BUFFER_PTR_LO",
            "raw": fmt_hex32(dw_ptr_lo),
            "meaning": "数据缓冲区 / SG 链表 64-bit 物理基址低 32 位",
        },
        {
            "bits": f"{d2}[31:0]",
            "field": "BUFFER_PTR_HI",
            "raw": fmt_hex32(dw_ptr_hi),
            "meaning": "数据缓冲区 / SG 链表 64-bit 物理基址高 32 位",
        },
        {
            "bits": f"{{{d2}, {d1}}}",
            "field": "BUFFER_PTR (64b)",
            "raw": fmt_hex64(buf_ptr),
            "meaning": f"完整 64-bit 物理地址 ({'SG List 基址' if blp else 'Data Buffer 基址'})",
        },
    ]
    meta = {"blp": blp, "ioc": ioc, "block_size": block_size, "buf_ptr": buf_ptr}
    return fields, warns, meta


def decode_transfer_descriptor(dwords: List[int], byte_count: int, i2c_mode: bool = False) -> Dict[str, Any]:
    dw0, dw1, dw2, dw3, dw4 = dwords
    cmd_attr = bits(dw0, 2, 0)
    tid = bits(dw0, 6, 3)

    attr_code, attr_desc = CMD_ATTR_MAP.get(cmd_attr, ("UNKNOWN", "未知类型"))
    warnings: List[str] = []
    cmd_fields: List[Dict[str, str]] = []
    bus_seq = ""
    summary = ""

    if byte_count < 20:
        warnings.append(
            f"当前仅输入了 {byte_count} 字节（完整 DMA Transfer Descriptor 为 20 字节），"
            f"未提供的 DWORD 已默认按 0x0000_0000 补齐。"
        )

    buf_fields, buf_warns, buf_meta = _build_data_buffer_fields(dw2, dw3, dw4, base_dw_idx=2)
    warnings.extend(buf_warns)
    blp = buf_meta["blp"]
    ioc = buf_meta["ioc"]
    block_size = buf_meta["block_size"]
    buf_ptr = buf_meta["buf_ptr"]

    mode_table = I2C_MODE_MAP if i2c_mode else I3C_MODE_MAP

    def fmt_mode(m: int) -> str:
        name, desc = mode_table[m]
        if not i2c_mode:
            i2c_name, _ = I2C_MODE_MAP[m]
            return f"{name} ({desc})  [若 DAT.DEVICE=1 则为 {i2c_name}]"
        return f"{name} ({desc})"

    def add_field(loc: str, name: str, raw: str, meaning: str) -> None:
        cmd_fields.append({"bits": loc, "field": name, "raw": raw, "meaning": meaning})

    add_field("DW0[2:0]", "CMD_ATTR", f"0x{cmd_attr:X} ({cmd_attr:03b}b)", f"{attr_code} - {attr_desc}")
    add_field("DW0[6:3]", "TID", f"0x{tid:X} ({tid})", "Transaction ID (事务标签，Response 描述符将原样回传)")
    if tid >= 0x8:
        warnings.append(f"TID = 0x{tid:X}；MIPI I3C HCI v1.0 Table 91 建议合法 TID 范围为 0x0..0x7 (0x8..0xF 标注保留，部分实现仍透传)。")

    # 0x0: Regular Data Transfer (Table 85)
    if cmd_attr == 0x0:
        cmd_code = bits(dw0, 14, 7)
        cp = bits(dw0, 15, 15)
        dev_idx = bits(dw0, 20, 16)
        rsvd_dw0 = bits(dw0, 25, 21)
        mode = bits(dw0, 28, 26)
        rnw = bits(dw0, 29, 29)
        roc = bits(dw0, 30, 30)
        toc = bits(dw0, 31, 31)
        data_len = bits(dw1, 31, 16)
        rsvd_dw1 = bits(dw1, 15, 0)

        is_hdr = (not i2c_mode) and (mode in (0x5, 0x6))
        dir_str = "READ (读)" if rnw else "WRITE (写)"
        toc_str = "STOP (P，传输结束发停止位)" if toc else "RESTART (Sr，传输结束发重复起始位)"
        roc_str = "REQUIRED (需要回写 Response)" if roc else "NOT_REQUIRED (PIO 成功时不回写 Response)"

        cmd_meaning = (
            (describe_hdr_cmd(cmd_code) if is_hdr else describe_ccc(cmd_code))
            if cp
            else f"0x{cmd_code:02X} (CP=0 时无效，普通 SDR/I2C Private 传输不使用 CMD)"
        )

        add_field("DW0[14:7]", "CMD", f"0x{cmd_code:02X}", cmd_meaning)
        add_field("DW0[15]", "CP", str(cp), "CCC / HDR 命令有效 (CCC_HDR)" if cp else "常规 SDR/I2C 私有数据传输 (CMD 无效)")
        add_field("DW0[20:16]", "DEV_INDEX", f"{dev_idx} (0x{dev_idx:02X})", f"目标设备在 DAT 表中的索引 (DAT[{dev_idx}])")
        if rsvd_dw0:
            add_field("DW0[25:21]", "RESERVED", f"0x{rsvd_dw0:02X}", "保留位 (应为 0)")
            warnings.append(f"DW0[25:21] RESERVED 位非零 (0x{rsvd_dw0:02X})。")
        add_field("DW0[28:26]", "MODE", f"0x{mode:X}", fmt_mode(mode))
        add_field("DW0[29]", "RNW", str(rnw), dir_str)
        add_field("DW0[30]", "ROC", str(roc), roc_str)
        add_field("DW0[31]", "TOC", str(toc), toc_str)
        add_field("DW1[31:16]", "DATA_LENGTH", f"{data_len} (0x{data_len:04X})", f"传输数据长度: {data_len} Bytes")
        if rsvd_dw1:
            add_field("DW1[15:0]", "RESERVED", f"0x{rsvd_dw1:04X}", "保留位 (应为 0)")
            warnings.append(f"DW1[15:0] RESERVED 位非零 (0x{rsvd_dw1:04X})。")

        if mode == 0x7 or (i2c_mode and mode >= 0x5):
            warnings.append(f"MODE = 0x{mode:X} 为保留/非法速率模式。")
        if byte_count == 20 and roc == 0:
            warnings.append("DMA 模式下 MIPI HCI v1.0 要求软件始终将 ROC 设为 1。")
        if byte_count == 20 and blp == 0 and data_len != 0 and block_size != 0 and data_len != block_size:
            warnings.append(f"DATA_LENGTH ({data_len} B) 与 Data Buffer BLOCK_SIZE ({block_size} B) 不一致，请确认缓冲大小。")
        if byte_count == 20 and blp == 0 and data_len == 0 and block_size != 0:
            warnings.append(f"DW1.DATA_LENGTH=0 但 DW2.BLOCK_SIZE={block_size} B（部分 DMA 实现会回退使用 BLOCK_SIZE）。")

        mode_short = mode_table[mode][0]
        end_tok = "P (STOP)" if toc else "Sr (RESTART)"
        data_tok = fmt_data_phase(data_len, rnw, i2c_mode)
        data_seg = f" + {data_tok}" if data_tok else ""
        if cp:
            if is_hdr:
                enthdr_code = 0x20 if mode == 6 else 0x21
                enthdr_name = "ENTHDR0" if mode == 6 else "ENTHDR1/2"
                summary = (
                    f"[常规传输] 向 DAT[{dev_idx}] 发起 {mode_short} {dir_str}，"
                    f"HDR 命令码 0x{cmd_code:02X}，长度 {data_len} Bytes，结束发 {'STOP' if toc else 'HDR Restart'}。"
                )
                hdr_data = f"[Data({data_len}B, 16b+Par2b+Pre)]" if data_len > 0 else "无数据"
                bus_seq = (
                    f"S + 7'h7E/W + ACK + {enthdr_name}(0x{enthdr_code:02X}) + T({odd_parity_tbit(enthdr_code)}) + "
                    f"Pre(01) + HDR_CMD(0x{cmd_code:02X})+DA(DAT[{dev_idx}])+Par(2b) + Pre(ACK) + "
                    f"{hdr_data} + Pre(01)+CRC5 + "
                    f"{'HDR_Exit + P (STOP)' if toc else 'HDR_Restart'}"
                )
            else:
                ccc_name = CCC_TABLE[cmd_code][0] if cmd_code in CCC_TABLE else f"CCC_0x{cmd_code:02X}"
                ccc_t = odd_parity_tbit(cmd_code)
                is_direct = bool(cmd_code & 0x80)
                if is_direct:
                    summary = (
                        f"[常规传输 / Direct CCC] 向 DAT[{dev_idx}] 发送定向 CCC {ccc_name}(0x{cmd_code:02X})，"
                        f"{dir_str} {data_len} Bytes ({mode_short})，结束发 {'STOP' if toc else 'Sr'}。"
                    )
                    bus_seq = (
                        f"S + 7'h7E/W + ACK + CCC(0x{cmd_code:02X} {ccc_name}) + T({ccc_t}) + Sr + "
                        f"DA(DAT[{dev_idx}])/{'R' if rnw else 'W'} + ACK{data_seg} + {end_tok}"
                    )
                else:
                    summary = (
                        f"[常规传输 / Broadcast CCC] 发送广播 CCC {ccc_name}(0x{cmd_code:02X})，"
                        f"负载 {data_len} Bytes ({mode_short})，结束发 {'STOP' if toc else 'Sr'}。"
                    )
                    bus_seq = (
                        f"S + 7'h7E/W + ACK + CCC(0x{cmd_code:02X} {ccc_name}) + T({ccc_t}){data_seg} + {end_tok}"
                    )
        else:
            summary = (
                f"[常规传输] 对 DAT[{dev_idx}] 执行 {mode_short} 私有{dir_str}，长度 {data_len} Bytes，"
                f"结束发 {'STOP' if toc else 'Repeated START'}。"
            )
            if i2c_mode:
                bus_seq = f"S + I2C_ADDR(DAT[{dev_idx}])/{'R' if rnw else 'W'} + ACK{data_seg} + {end_tok}"
            else:
                bus_seq = (
                    f"S + [可选7'h7E/W + ACK + Sr] + DA(DAT[{dev_idx}])/{'R' if rnw else 'W'} + ACK"
                    f"{data_seg} + {end_tok}"
                )

    # 0x1: Immediate Data Transfer (Table 84)
    elif cmd_attr == 0x1:
        cmd_code = bits(dw0, 14, 7)
        cp = bits(dw0, 15, 15)
        dev_idx = bits(dw0, 20, 16)
        rsvd_dw0 = bits(dw0, 22, 21)
        byte_cnt = bits(dw0, 25, 23)
        mode = bits(dw0, 28, 26)
        rnw = bits(dw0, 29, 29)
        roc = bits(dw0, 30, 30)
        toc = bits(dw0, 31, 31)

        is_hdr = (not i2c_mode) and (mode in (0x5, 0x6))
        valid_cnt = min(byte_cnt, 4)
        imm_bytes = [(dw1 >> (8 * i)) & 0xFF for i in range(4)]
        imm_valid_bytes = imm_bytes[:valid_cnt]
        imm_valid_str = " ".join(f"0x{b:02X}" for b in imm_valid_bytes) if valid_cnt > 0 else "(无负载)"

        cmd_meaning = (
            (describe_hdr_cmd(cmd_code) if is_hdr else describe_ccc(cmd_code))
            if cp
            else f"0x{cmd_code:02X} (CP=0 时无效)"
        )

        add_field("DW0[14:7]", "CMD", f"0x{cmd_code:02X}", cmd_meaning)
        add_field("DW0[15]", "CP", str(cp), "CCC / HDR 命令有效 (CCC_HDR)" if cp else "常规 SDR/I2C 私有立即写 (CMD 无效)")
        add_field("DW0[20:16]", "DEV_INDEX", f"{dev_idx} (0x{dev_idx:02X})", f"目标设备 DAT 索引 (DAT[{dev_idx}])")
        if rsvd_dw0:
            add_field("DW0[22:21]", "RESERVED", f"0x{rsvd_dw0:X}", "保留位 (应为 0)")
            warnings.append(f"DW0[22:21] RESERVED 位非零 (0x{rsvd_dw0:X})。")
        add_field(
            "DW0[25:23]", "BYTE_CNT", f"{byte_cnt}",
            f"有效立即数写字节数: {byte_cnt} Byte(s)" if byte_cnt <= 4 else f"非法值 {byte_cnt} (仅允许 0..4，硬件应报 0xA NOT_SUPPORTED)"
        )
        add_field("DW0[28:26]", "MODE", f"0x{mode:X}", fmt_mode(mode))
        add_field("DW0[29]", "RNW", str(rnw), "WRITE (合法)" if rnw == 0 else "READ (非法！Immediate 仅支持写，硬件应报 0xA)")
        add_field("DW0[30]", "ROC", str(roc), "REQUIRED" if roc else "NOT_REQUIRED")
        add_field("DW0[31]", "TOC", str(toc), "STOP (P)" if toc else "RESTART (Sr)")

        extra_payload_note = ""
        if cp and not is_hdr and cmd_code in (0x00, 0x01, 0x80, 0x81) and valid_cnt >= 1:
            ev_desc, ev_warns = decode_enec_disec_byte(imm_valid_bytes[0], is_disec=(cmd_code in (0x01, 0x81)))
            extra_payload_note = f" | 事件位域: {ev_desc}"
            warnings.extend(ev_warns)

        add_field(
            "DW1[31:0]", "DATA_BYTE_1..4", fmt_hex32(dw1),
            f"小端立即写数据: B1=0x{imm_bytes[0]:02X}, B2=0x{imm_bytes[1]:02X}, B3=0x{imm_bytes[2]:02X}, B4=0x{imm_bytes[3]:02X} -> 有效送信: [{imm_valid_str}]{extra_payload_note}"
        )

        if rnw != 0:
            warnings.append("Immediate Data Transfer 不允许 RNW=1（规范要求必须为 0，否则报 ERR_STATUS=0xA）。")
        if byte_cnt > 4:
            warnings.append(f"BYTE_CNT={byte_cnt} 超出 0..4 合法范围（规范保留值，硬件报 ERR_STATUS=0xA）。")
        if byte_count == 20 and roc == 0:
            warnings.append("DMA 模式下建议将 ROC 设为 1。")

        mode_short = mode_table[mode][0]
        end_tok = "P (STOP)" if toc else "Sr (RESTART)"
        imm_wire = fmt_i2c_tx_bytes(imm_valid_bytes) if i2c_mode else fmt_sdr_tx_bytes(imm_valid_bytes)
        imm_seg = f" + {imm_wire}" if imm_wire else ""
        if cp and not is_hdr:
            ccc_name = CCC_TABLE[cmd_code][0] if cmd_code in CCC_TABLE else f"CCC_0x{cmd_code:02X}"
            ccc_t = odd_parity_tbit(cmd_code)
            scope = "定向" if (cmd_code & 0x80) else "广播"
            summary = (
                f"[立即数写 / {scope} CCC] 发送 {ccc_name}(0x{cmd_code:02X}) "
                f"{'至 DAT[' + str(dev_idx) + '] ' if (cmd_code & 0x80) else ''}"
                f"携带 {byte_cnt}B 立即数 [{imm_valid_str}]{extra_payload_note} ({mode_short})，结束发 {'STOP' if toc else 'Sr'}。"
            )
            if cmd_code & 0x80:
                bus_seq = (
                    f"S + 7'h7E/W + ACK + CCC(0x{cmd_code:02X} {ccc_name}) + T({ccc_t}) + Sr + "
                    f"DA(DAT[{dev_idx}])/W + ACK{imm_seg} + {end_tok}"
                )
            else:
                bus_seq = (
                    f"S + 7'h7E/W + ACK + CCC(0x{cmd_code:02X} {ccc_name}) + T({ccc_t}){imm_seg} + {end_tok}"
                )
        elif cp and is_hdr:
            enthdr_code = 0x20 if mode == 6 else 0x21
            enthdr_name = "ENTHDR0" if mode == 6 else "ENTHDR1/2"
            summary = (
                f"[立即数写] 向 DAT[{dev_idx}] 以 {mode_short} 直接写入 {byte_cnt}B 立即数 [{imm_valid_str}]"
                f" (HDR CMD=0x{cmd_code:02X})，结束发 {'STOP' if toc else 'Sr'}。"
            )
            bus_seq = (
                f"S + 7'h7E/W + ACK + {enthdr_name}(0x{enthdr_code:02X}) + T({odd_parity_tbit(enthdr_code)}) + "
                f"Pre(01) + HDR_CMD(0x{cmd_code:02X})+DA(DAT[{dev_idx}])+Par(2b) + Pre(ACK) + "
                f"[{imm_valid_str}](16b+Par2b+Pre) + Pre(01)+CRC5 + "
                f"{'HDR_Exit + P (STOP)' if toc else 'HDR_Restart'}"
            )
        else:
            summary = (
                f"[立即数写] 向 DAT[{dev_idx}] 以 {mode_short} 直接写入 {byte_cnt}B 立即数 [{imm_valid_str}]，"
                f"结束发 {'STOP' if toc else 'Sr'}。"
            )
            if i2c_mode:
                bus_seq = f"S + I2C_ADDR(DAT[{dev_idx}])/W + ACK{imm_seg} + {end_tok}"
            else:
                bus_seq = f"S + [可选7'h7E/W + ACK + Sr] + DA(DAT[{dev_idx}])/W + ACK{imm_seg} + {end_tok}"

    # 0x2: Address Assignment Command (Table 83)
    elif cmd_attr == 0x2:
        cmd_code = bits(dw0, 14, 7)
        rsvd_15 = bits(dw0, 15, 15)
        dev_idx = bits(dw0, 20, 16)
        rsvd_25_21 = bits(dw0, 25, 21)
        dev_cnt = bits(dw0, 29, 26)
        roc = bits(dw0, 30, 30)
        toc = bits(dw0, 31, 31)

        if cmd_code == 0x07:
            cmd_meaning = "ENTDAA (0x07) - Enter Dynamic Address Assignment (广播动态地址分配)"
        elif cmd_code == 0x87:
            cmd_meaning = "SETDASA (0x87) - Set Dynamic Address from Static Address (静态地址转动态地址)"
        else:
            cmd_meaning = f"0x{cmd_code:02X} (非法！地址分配命令仅允许 0x07 ENTDAA 或 0x87 SETDASA)"
            warnings.append(f"Address Assignment 命令的 CMD=0x{cmd_code:02X} 非法，规范仅支持 0x07 (ENTDAA) 或 0x87 (SETDASA)。")

        add_field("DW0[14:7]", "CMD", f"0x{cmd_code:02X}", cmd_meaning)
        if rsvd_15:
            add_field("DW0[15]", "RESERVED", str(rsvd_15), "保留位 (应为 0)")
            warnings.append("DW0[15] RESERVED 位非零。")
        add_field("DW0[20:16]", "DEV_INDEX", f"{dev_idx} (0x{dev_idx:02X})", f"起始 DAT 表项索引 (从 DAT[{dev_idx}] 开始连续分配)")
        if rsvd_25_21:
            add_field("DW0[25:21]", "RESERVED", f"0x{rsvd_25_21:02X}", "保留位 (应为 0)")
            warnings.append(f"DW0[25:21] RESERVED 位非零 (0x{rsvd_25_21:02X})。")
        idx_end = dev_idx + dev_cnt - 1 if dev_cnt > 0 else dev_idx
        add_field(
            "DW0[29:26]", "DEV_COUNT", f"{dev_cnt} (0x{dev_cnt:X})",
            f"本次待分配动态地址的设备数量: {dev_cnt} 个" + (f" (DAT[{dev_idx}..{idx_end}])" if dev_cnt > 1 else f" (DAT[{dev_idx}])" if dev_cnt == 1 else " (0 个)")
        )
        add_field("DW0[30]", "ROC", str(roc), "REQUIRED (完成后返回 Response)" if roc else "NOT_REQUIRED (PIO 成功时不返回 Response)")
        add_field("DW0[31]", "TOC", str(toc), "STOP (P，完成后发停止位)" if toc else "RESTART (Sr，完成后发重复起始位)")
        if dw1 != 0:
            add_field("DW1[31:0]", "RESERVED", fmt_hex32(dw1), "保留字段 (应为 0)")
            warnings.append(f"Address Assignment 命令的 DW1 为 RESERVED，当前非零 ({fmt_hex32(dw1)})。")
        else:
            add_field("DW1[31:0]", "RESERVED", fmt_hex32(dw1), "保留字段 (0，符合规范)")

        if cmd_code == 0x07 and toc == 0:
            warnings.append("规范 Table 83 规定：ENTDAA 命令必须将 TOC 设为 1 (STOP)！")
        if dev_cnt == 0:
            warnings.append("DEV_COUNT = 0，不会为任何从机分配地址。")
        if byte_count == 20 and roc == 0:
            warnings.append("DMA 模式下 MIPI HCI v1.0 要求将 ROC 设为 1。")

        if cmd_code == 0x07:
            summary = (
                f"[动态地址分配 ENTDAA] 从 DAT[{dev_idx}] 起为最多 {dev_cnt} 个 I3C 从机分配动态地址"
                f"（硬件读回 PID/BCR/DCR 写入 DCT），TID={tid}，完成后发 {'STOP' if toc else 'Sr'} 并"
                f"{'返回 Response' if roc else '不要求成功 Response'}。"
            )
            bus_seq = (
                f"S + 7'h7E/W + ACK + ENTDAA(0x07) + T({odd_parity_tbit(0x07)}) + "
                f"[Sr + 7'h7E/R + ACK + PID(48b)+BCR(8b)+DCR(8b)(无T-bit) + DA(7b)+Par(1b) + ACK] x {dev_cnt} + "
                f"{'P (STOP)' if toc else 'Sr'}"
            )
        elif cmd_code == 0x87:
            summary = (
                f"[静态转动态地址 SETDASA] 从 DAT[{dev_idx}] 起连续为 {dev_cnt} 个从机"
                f"按静态地址分配动态地址，TID={tid}，完成后发 {'STOP' if toc else 'Sr'}。"
            )
            bus_seq = (
                f"S + 7'h7E/W + ACK + SETDASA(0x87) + T({odd_parity_tbit(0x87)}) + "
                f"[Sr + SA(DAT[i])/W + ACK + (DAT[i].DA<<1)(8b) + T(Par)] x {dev_cnt} + "
                f"{'P (STOP)' if toc else 'Sr'}"
            )
        else:
            summary = f"[非法地址分配命令] CMD=0x{cmd_code:02X}, DEV_INDEX={dev_idx}, DEV_COUNT={dev_cnt}, TID={tid}。"
            bus_seq = "(非法命令，硬件应拦截并返回 ERR_STATUS=0xA NOT_SUPPORTED)"

    # 0x3: Combo Transfer (Table 86)
    elif cmd_attr == 0x3:
        cmd_code = bits(dw0, 14, 7)
        cp = bits(dw0, 15, 15)
        dev_idx = bits(dw0, 20, 16)
        rsvd_21 = bits(dw0, 21, 21)
        dlp = bits(dw0, 23, 22)
        fpm = bits(dw0, 24, 24)
        sub_16b = bits(dw0, 25, 25)
        mode = bits(dw0, 28, 26)
        rnw = bits(dw0, 29, 29)
        roc = bits(dw0, 30, 30)
        toc = bits(dw0, 31, 31)
        data_len = bits(dw1, 31, 16)
        suboffset = bits(dw1, 15, 0)

        dir_str = "READ (读)" if rnw else "WRITE (写)"
        dlp_name, dlp_desc = DLP_MAP[dlp]
        eff_offset = suboffset if sub_16b else (suboffset & 0xFF)
        offset_fmt = f"0x{eff_offset:04X} (16-bit)" if sub_16b else f"0x{eff_offset:02X} (8-bit, 低字节有效)"
        mode_short = mode_table[mode][0]
        is_hdr_mode = (not i2c_mode) and (mode in (0x5, 0x6))

        add_field("DW0[14:7]", "CMD", f"0x{cmd_code:02X}", describe_hdr_cmd(cmd_code) if cp else f"0x{cmd_code:02X} (CP=0，SDR/I2C Combo 不使用 HDR CMD)")
        add_field("DW0[15]", "CP", str(cp), "HDR 命令码有效 (CCC_HDR)" if cp else "SDR/I2C 传输 (CMD 无效)")
        add_field("DW0[20:16]", "DEV_INDEX", f"{dev_idx} (0x{dev_idx:02X})", f"目标设备 DAT 索引 (DAT[{dev_idx}])")
        if rsvd_21:
            add_field("DW0[21]", "RESERVED", str(rsvd_21), "保留位 (应为 0)")
            warnings.append("DW0[21] RESERVED 位非零。")
        add_field("DW0[23:22]", "DATA_LENGTH_POSITION", f"{dlp} ({dlp:02b}b)", f"{dlp_name} - {dlp_desc}")
        add_field(
            "DW0[24]", "FIRST_PHASE_MODE", str(fpm),
            f"MODE (第一阶段采用 MODE={mode_short})" if fpm else "SDR (第一阶段写子偏移采用 SDR 模式，第二阶段采用 MODE)"
        )
        add_field("DW0[25]", "16_BIT_SUBOFFSET", str(sub_16b), "16-bit Sub-Offset" if sub_16b else "8-bit Sub-Offset")
        add_field("DW0[28:26]", "MODE", f"0x{mode:X}", fmt_mode(mode))
        add_field("DW0[29]", "RNW", str(rnw), f"第二阶段方向: {dir_str}")
        add_field("DW0[30]", "ROC", str(roc), "REQUIRED" if roc else "NOT_REQUIRED")
        add_field("DW0[31]", "TOC", str(toc), "STOP (P)" if toc else "RESTART (Sr)")
        add_field("DW1[31:16]", "DATA_LENGTH", f"{data_len} (0x{data_len:04X})", f"第二阶段数据传输长度: {data_len} Bytes")
        add_field("DW1[15:0]", "OFFSET / SUBOFFSET", f"0x{suboffset:04X}", f"目标寄存器/子地址偏移: {offset_fmt}")

        if data_len == 0:
            warnings.append("Combo Transfer 规范要求 DATA_LENGTH 必须为非零值。")
        if dlp == 3:
            warnings.append("DATA_LENGTH_POSITION = 2'b11 为保留/非法值。")
        if fpm == 0 and dlp != 0:
            warnings.append("FIRST_PHASE_MODE=0 (第一阶段 SDR) 时 DATA_LENGTH_POSITION 无效（仅用于第一阶段 HDR）。")
        if byte_count == 20 and roc == 0:
            warnings.append("DMA 模式下 MIPI HCI v1.0 要求将 ROC 设为 1。")

        end_tok = "P (STOP)" if toc else "Sr (RESTART)"
        offset_bytes = [(eff_offset >> 8) & 0xFF, eff_offset & 0xFF] if sub_16b else [eff_offset & 0xFF]
        offset_wire = fmt_i2c_tx_bytes(offset_bytes) if i2c_mode else fmt_sdr_tx_bytes(offset_bytes)
        data_tok = fmt_data_phase(data_len, rnw, i2c_mode)
        data_seg = f" + {data_tok}" if data_tok else ""
        if not is_hdr_mode:
            phase_desc = f"{mode_short} + {mode_short}"
            if i2c_mode:
                bus_seq = (
                    f"S + I2C_ADDR(DAT[{dev_idx}])/W + ACK + {offset_wire} + Sr + "
                    f"I2C_ADDR(DAT[{dev_idx}])/{'R' if rnw else 'W'} + ACK{data_seg} + {end_tok}"
                )
            else:
                bus_seq = (
                    f"S + [可选7'h7E/W + ACK + Sr] + DA(DAT[{dev_idx}])/W + ACK + {offset_wire} + Sr + "
                    f"DA(DAT[{dev_idx}])/{'R' if rnw else 'W'} + ACK{data_seg} + {end_tok}"
                )
        elif fpm == 0:
            phase_desc = f"SDR + {mode_short}"
            enthdr_code = 0x20 if mode == 6 else 0x21
            enthdr_name = "ENTHDR0" if mode == 6 else "ENTHDR1/2"
            bus_seq = (
                f"S + [可选7'h7E/W + ACK + Sr] + DA(DAT[{dev_idx}])/W + ACK + {offset_wire} + Sr + "
                f"7'h7E/W + ACK + {enthdr_name}(0x{enthdr_code:02X}) + T({odd_parity_tbit(enthdr_code)}) + "
                f"Pre(01) + HDR_CMD(0x{cmd_code:02X})+DA+Par(2b) + Pre(ACK) + "
                f"[Data({data_len}B, 16b+Par2b+Pre)] + Pre(01)+CRC5 + "
                f"{'HDR_Exit + P (STOP)' if toc else 'HDR_Restart'}"
            )
        else:
            phase_desc = f"{mode_short} + {mode_short}"
            enthdr_code = 0x20 if mode == 6 else 0x21
            enthdr_name = "ENTHDR0" if mode == 6 else "ENTHDR1/2"
            wr_cmd = cmd_code & 0x7F
            if dlp == 1:
                p1_data = f"Length({data_len}) + Offset({offset_fmt})"
            elif dlp == 2:
                p1_data = f"Offset({offset_fmt}) + Length({data_len})"
            else:
                p1_data = f"Offset({offset_fmt})" if sub_16b else f"0x00 + Offset({offset_fmt})"
            bus_seq = (
                f"S + 7'h7E/W + ACK + {enthdr_name}(0x{enthdr_code:02X}) + T({odd_parity_tbit(enthdr_code)}) + "
                f"Pre(01) + WrCmd(0x{wr_cmd:02X})+DA(DAT[{dev_idx}])+Par(2b) + Pre(ACK) + "
                f"[{p1_data}](16b+Par2b+Pre) + Pre(01)+CRC5 + HDR_Sr + "
                f"Pre(01) + CMD(0x{cmd_code:02X})+DA+Par(2b) + Pre(ACK) + "
                f"[Data({data_len}B, 16b+Par2b+Pre)] + Pre(01)+CRC5 + "
                f"{'HDR_Exit + P (STOP)' if toc else 'HDR_Restart'}"
            )

        summary = (
            f"[组合传输 Combo ({phase_desc})] 向 DAT[{dev_idx}] 先写子偏移 {offset_fmt}，"
            f"再以 {mode_short} 执行 {dir_str} {data_len} Bytes，结束发 {'STOP' if toc else 'Sr'}。"
        )

    # 0x7: Internal Control (Tables 87-90)
    elif cmd_attr == 0x7:
        vip = bits(dw0, 7, 7)
        mipi_cmd = bits(dw0, 11, 8)
        mipi_rsvd = bits(dw0, 31, 12)

        ic_name, ic_desc = MIPI_IC_CMD_MAP.get(mipi_cmd, (f"RESERVED (0x{mipi_cmd:X})", "保留/未定义的 MIPI 内部控制子命令"))
        add_field("DW0[7]", "VENDOR_INFO_PRESENT", str(vip), "存在 Vendor 扩展参数 (DW1 有效)" if vip else "无 Vendor 扩展参数")
        add_field("DW0[11:8]", "MIPI_CMD", f"0x{mipi_cmd:X}", f"{ic_name} - {ic_desc}")

        if mipi_cmd == 0x0:
            if mipi_rsvd:
                add_field("DW0[31:12]", "MIPI_RESERVED", f"0x{mipi_rsvd:05X}", "保留位 (应为 0)")
                warnings.append(f"NoOp 命令的 DW0[31:12] 非零 (0x{mipi_rsvd:05X})。")
            summary = f"[内部控制 NoOp] 控制器空操作（不触发 I3C 总线活动，与前后命令保序执行），TID={tid}。"
        elif mipi_cmd == 0x1:
            on_off = bits(dw0, 12, 12)
            rsvd_hi = bits(dw0, 31, 13)
            add_field("DW0[12]", "ON_OFF", str(on_off), "Lock ON (锁定当前 Ring Bundle 独占调度)" if on_off else "Lock OFF (解除 Ring Bundle 锁定)")
            if rsvd_hi:
                add_field("DW0[31:13]", "MIPI_RESERVED", f"0x{rsvd_hi:05X}", "保留位 (应为 0)")
                warnings.append(f"DW0[31:13] 保留位非零 (0x{rsvd_hi:05X})。")
            summary = f"[内部控制 Lock/Unlock] {'锁定' if on_off else '解锁'}当前 Ring Bundle 独占命令调度，TID={tid}。"
        elif mipi_cmd == 0x2:
            on_off = bits(dw0, 12, 12)
            rsvd_hi = bits(dw0, 31, 13)
            add_field("DW0[12]", "ON_OFF", str(on_off), "IBA_INCLUDE ON (每次 START 自动发 7'h7E 广播头)" if on_off else "IBA_INCLUDE OFF (关闭自动 7'h7E 广播头)")
            if rsvd_hi:
                add_field("DW0[31:13]", "MIPI_RESERVED", f"0x{rsvd_hi:05X}", "保留位 (应为 0)")
                warnings.append(f"DW0[31:13] 保留位非零 (0x{rsvd_hi:05X})。")
            summary = f"[内部控制 Include 7E] 动态{'开启' if on_off else '关闭'}总线 7'h7E 广播头自动发送 (IBA_INCLUDE={on_off})，TID={tid}。"
        elif mipi_cmd == 0x3:
            op_type = bits(dw0, 13, 12)
            ctx_idx = bits(dw0, 18, 14)
            rsvd_hi = bits(dw0, 31, 19)
            add_field("DW0[13:12]", "OP_TYPE", f"0x{op_type:X}", DEV_CTX_OP_MAP[op_type])
            add_field("DW0[18:14]", "INDEX", f"{ctx_idx} (0x{ctx_idx:02X})", f"目标 Device Context / DCT 索引 {ctx_idx}")
            if rsvd_hi:
                add_field("DW0[31:19]", "MIPI_RESERVED", f"0x{rsvd_hi:04X}", "保留位 (应为 0)")
                warnings.append(f"DW0[31:19] 保留位非零 (0x{rsvd_hi:04X})。")
            summary = f"[内部控制 Device Context Update] 对索引 {ctx_idx} 执行 {DEV_CTX_OP_MAP[op_type]}，TID={tid}。"
        else:
            add_field("DW0[31:12]", "MIPI_RESERVED", f"0x{mipi_rsvd:05X}", "子命令保留区域")
            warnings.append(f"未知的 Internal Control MIPI_CMD=0x{mipi_cmd:X}。")
            summary = f"[内部控制] 未定义子命令 MIPI_CMD=0x{mipi_cmd:X}，TID={tid}。"

        add_field("DW1[31:0]", "VENDOR_SPECIFIC", fmt_hex32(dw1), "厂商自定义参数" if vip else "未使用 (VIP=0)")
        bus_seq = "(Internal Control 命令仅作用于主机控制器内部状态，不产生 I3C 总线波形)"

    # 0x4 - 0x6: Reserved
    else:
        add_field("DW0[31:7]", "UNPARSED", f"0x{bits(dw0, 31, 7):07X}", "因 CMD_ATTR 为保留值，其余字段未定义")
        add_field("DW1[31:0]", "UNPARSED", fmt_hex32(dw1), "因 CMD_ATTR 为保留值，未定义")
        warnings.append(f"CMD_ATTR = 0x{cmd_attr:X} 属于 MIPI HCI v1.0 保留值 (0x4..0x6)，主机控制器将拦截并返回 ERR_STATUS = 0xA (NOT_SUPPORTED)。")
        summary = f"[非法命令描述符] CMD_ATTR=0x{cmd_attr:X} (Reserved)，TID={tid}，控制器不会发起任何 I3C 传输。"
        bus_seq = "(无总线动作；硬件直接回报 Response ERR_STATUS=0xA NOT_SUPPORTED)"

    if byte_count == 20:
        if cmd_attr in (0x0, 0x3):
            if blp:
                dma_note = f"DMA 缓冲采用 Scatter-Gather 链表 @ {fmt_hex64(buf_ptr)} (共 {block_size} 项)"
            else:
                dma_note = f"DMA 连续缓冲 @ {fmt_hex64(buf_ptr)} (大小 {block_size} B)"
            summary += f" {dma_note}，IOC={ioc}。"
        else:
            if blp or block_size or buf_ptr:
                summary += f" (附带 Data Buffer 字段: PTR={fmt_hex64(buf_ptr)}, SIZE={block_size}, BLP={blp}, IOC={ioc})"
            else:
                summary += f" (无外部 DMA 数据缓冲，IOC={ioc})"

    return {
        "type": "cmd",
        "title": "MIPI I3C HCI v1.0 Transfer Descriptor (20-Byte)",
        "spec_ref": "Section 8.3 & 8.4 (Tables 80–90)",
        "size_bytes": 20,
        "dwords": [fmt_hex32(w) for w in dwords],
        "dw_tags": [
            "Command Descriptor Lo",
            "Command Descriptor Hi",
            "Data Buffer Flags / Size",
            "Data Buffer Pointer Lo",
            "Data Buffer Pointer Hi",
        ],
        "bytes_le": " ".join(f"{b:02X}" for w in dwords for b in w.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": bus_seq,
        "sections": [
            {"title": "1. Command Descriptor (DW0..DW1, 8 Bytes)", "fields": cmd_fields},
            {"title": "2. Data Buffer Descriptor (DW2..DW4, 12 Bytes)", "fields": buf_fields},
        ],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Section 8.1: Device Address Table (DAT) Entry (8 Bytes, Table 78)
# ---------------------------------------------------------------------------

def decode_dat_entry(dwords: List[int]) -> Dict[str, Any]:
    dw0, dw1 = dwords
    warnings: List[str] = []

    sa = bits(dw0, 6, 0)
    rsvd_11_7 = bits(dw0, 11, 7)
    ibi_payload = bits(dw0, 12, 12)
    sir_reject = bits(dw0, 13, 13)
    mr_reject = bits(dw0, 14, 14)
    ts = bits(dw0, 15, 15)
    da_raw = bits(dw0, 23, 16)
    rsvd_25_24 = bits(dw0, 25, 24)
    ring_id = bits(dw0, 28, 26)
    nack_retry = bits(dw0, 30, 29)
    device = bits(dw0, 31, 31)

    ac_mask = bits(dw1, 7, 0)
    ac_val = bits(dw1, 15, 8)
    ac_mode = bits(dw1, 18, 16)
    ac_hdr_code = bits(dw1, 26, 19)
    rsvd_dw1 = bits(dw1, 31, 27)

    da_desc, da_warn = format_da_with_parity(da_raw)
    if da_warn:
        warnings.append(da_warn)
    if rsvd_11_7:
        warnings.append(f"DW0[11:7] RESERVED 位非零 (0x{rsvd_11_7:02X})。")
    if rsvd_25_24:
        warnings.append(f"DW0[25:24] RESERVED 位非零 (0x{rsvd_25_24:X})。")
    if rsvd_dw1:
        warnings.append(f"DW1[31:27] RESERVED 位非零 (0x{rsvd_dw1:02X})。")

    ac_mode_name, ac_mode_desc = I3C_MODE_MAP[ac_mode]
    if ac_mode == 0x7:
        warnings.append("DW1[18:16] AUTOCMD_MODE = 0x7 为保留值。")
    if device == 0 and ac_mask != 0 and ac_mode in (0x5, 0x6) and ac_hdr_code < 0x80:
        warnings.append(
            f"AUTOCMD_HDR_CODE = 0x{ac_hdr_code:02X} (< 0x80)；规范 Table 78 规定若低于 0x80，主机控制器将自动按 0x80 执行 HDR 读。"
        )
    if device == 1 and (da_raw != 0 or ts or ibi_payload or ac_mask != 0):
        warnings.append("当前条目为 Legacy I2C 设备 (DEVICE=1)，动态地址 / IBI 时间戳 / Auto-Command 字段对其无意义。")

    dw0_fields = [
        {"bits": "DW0[6:0]", "field": "STATIC_ADDRESS", "raw": f"7'h{sa:02X}", "meaning": "I3C / Legacy I2C 7-bit 静态地址" + (" (未配置/0)" if sa == 0 else "")},
        {"bits": "DW0[11:7]", "field": "RESERVED", "raw": f"0x{rsvd_11_7:02X}", "meaning": "保留位 (应为 0)" if rsvd_11_7 == 0 else "保留位 (非零告警)"},
        {"bits": "DW0[12]", "field": "IBI_PAYLOAD", "raw": str(ibi_payload), "meaning": "PAYLOAD (1: 该从机 IBI 携带 MDB/数据负载，对应 BCR[2])" if ibi_payload else "NO_PAYLOAD (0: 该从机 IBI 不携带数据负载)"},
        {"bits": "DW0[13]", "field": "SIR_REJECT", "raw": str(sir_reject), "meaning": "REJECT (1: NACK 拒绝该从机 SIR/IBI 并自动发 DISEC)" if sir_reject else "ACCEPT (0: ACK 接受该从机 SIR/IBI)"},
        {"bits": "DW0[14]", "field": "MR_REJECT", "raw": str(mr_reject), "meaning": "REJECT (1: NACK 拒绝该从机主控权请求并自动发 DISEC)" if mr_reject else "ACCEPT (0: ACK 接受主控权请求)"},
        {"bits": "DW0[15]", "field": "TS", "raw": str(ts), "meaning": "TS (1: 对该从机 IBI 附加主控时间戳)" if ts else "NO_TS (0: 不附加主控时间戳)"},
        {"bits": "DW0[23:16]", "field": "DYNAMIC_ADDRESS", "raw": f"0x{da_raw:02X}", "meaning": f"I3C 动态地址 (含 Bit23 奇校验): {da_desc}"},
        {"bits": "DW0[25:24]", "field": "RESERVED", "raw": f"0x{rsvd_25_24:X}", "meaning": "保留位 (应为 0)" if rsvd_25_24 == 0 else "保留位 (非零告警)"},
        {"bits": "DW0[28:26]", "field": "RING_ID", "raw": str(ring_id), "meaning": f"该从机 IBI 路由至 Ring Bundle #{ring_id}"},
        {"bits": "DW0[30:29]", "field": "DEV_NACK_RETRY_CNT", "raw": str(nack_retry), "meaning": f"目标地址 NACK 自动重试次数: {nack_retry} 次"},
        {"bits": "DW0[31]", "field": "DEVICE", "raw": str(device), "meaning": "I2C (1: Legacy I2C 设备)" if device else "I3C (0: I3C 设备)"},
    ]

    dw1_fields = [
        {"bits": "DW1[7:0]", "field": "AUTOCMD_MASK", "raw": f"0x{ac_mask:02X}", "meaning": "Auto-Command 触发用的 IBI MDB 掩码" + (" (全 0，通常不按 MDB 位匹配)" if ac_mask == 0 else "")},
        {"bits": "DW1[15:8]", "field": "AUTOCMD_VALUE", "raw": f"0x{ac_val:02X}", "meaning": "Auto-Command 触发匹配的 IBI MDB 目标值"},
        {"bits": "DW1[18:16]", "field": "AUTOCMD_MODE", "raw": f"0x{ac_mode:X}", "meaning": f"{ac_mode_name} ({ac_mode_desc})"},
        {"bits": "DW1[26:19]", "field": "AUTOCMD_HDR_CODE", "raw": f"0x{ac_hdr_code:02X}", "meaning": "Auto-Command HDR 读命令码 (仅 HDR 模式有效；<0x80 时硬件按 0x80 处理)"},
        {"bits": "DW1[31:27]", "field": "RESERVED", "raw": f"0x{rsvd_dw1:02X}", "meaning": "保留位 (应为 0)" if rsvd_dw1 == 0 else "保留位 (非零告警)"},
    ]

    if device:
        summary = f"[DAT 表项 / Legacy I2C] 静态地址 SA=7'h{sa:02X}，NACK 重试 {nack_retry} 次。"
    else:
        ac_str = (
            f"Auto-Cmd 已配置 (MDB & 0x{ac_mask:02X} == 0x{ac_val:02X}, {ac_mode_name})"
            if ac_mask != 0
            else "未启用 Auto-Cmd"
        )
        summary = (
            f"[DAT 表项 / I3C] DA={da_desc}，SA=7'h{sa:02X}，Ring#{ring_id}，NACK 重试 {nack_retry} 次；"
            f"IBI={'有负载' if ibi_payload else '无负载'}/{'拒绝SIR' if sir_reject else '接受SIR'}/"
            f"{'拒绝MR' if mr_reject else '接受MR'}/{'带时间戳' if ts else '无时间戳'}；{ac_str}。"
        )

    return {
        "type": "dat",
        "title": "MIPI I3C HCI v1.0 Device Address Table (DAT) Entry (8-Byte)",
        "spec_ref": "Section 8.1 (Table 78)",
        "size_bytes": 8,
        "dwords": [fmt_hex32(w) for w in dwords],
        "dw_tags": ["DAT DW0 (Address / IBI / Control)", "DAT DW1 (Auto-Command Config)"],
        "bytes_le": " ".join(f"{b:02X}" for w in dwords for b in w.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": None,
        "sections": [
            {"title": "1. DAT DW0 — 设备地址与 IBI 控制 (Bytes 0..3)", "fields": dw0_fields},
            {"title": "2. DAT DW1 — Auto-Command 配置 (Bytes 4..7)", "fields": dw1_fields},
        ],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Section 8.2: Device Characteristic Table (DCT) Entry (16 Bytes, Table 79)
# ---------------------------------------------------------------------------

def decode_dct_entry(dwords: List[int]) -> Dict[str, Any]:
    dw0, dw1, dw2, dw3 = dwords
    warnings: List[str] = []

    pid_hi = dw0 & 0xFFFFFFFF
    pid_lo = bits(dw1, 15, 0)
    rsvd_dw1 = bits(dw1, 31, 16)
    pid48 = (pid_hi << 16) | pid_lo

    dcr = bits(dw2, 7, 0)
    bcr = bits(dw2, 15, 8)
    rsvd_dw2 = bits(dw2, 31, 16)

    da_raw = bits(dw3, 7, 0)
    rsvd_dw3 = bits(dw3, 31, 8)

    if rsvd_dw1:
        warnings.append(f"DW1[31:16] RESERVED 位非零 (0x{rsvd_dw1:04X})。")
    if rsvd_dw2:
        warnings.append(f"DW2[31:16] RESERVED 位非零 (0x{rsvd_dw2:04X})。")
    if rsvd_dw3:
        warnings.append(f"DW3[31:8] RESERVED 位非零 (0x{rsvd_dw3:06X})。")

    da_desc, da_warn = format_da_with_parity(da_raw)
    if da_warn:
        warnings.append(da_warn)

    # MIPI I3C 48-bit PID breakdown
    mipi_mfg_id = bits(pid48, 47, 33)
    id_type = bits(pid48, 32, 32)
    part_id = bits(pid48, 31, 16)
    inst_id = bits(pid48, 15, 12)
    extra_info = bits(pid48, 11, 0)
    if id_type == 0:
        pid_detail = (
            f"MIPI MfgID=0x{mipi_mfg_id:04X}, ID_TYPE=0(Vendor Fixed), "
            f"PartID=0x{part_id:04X}, Instance=0x{inst_id:X}, Extra=0x{extra_info:03X}"
        )
    else:
        pid_detail = f"MIPI MfgID=0x{mipi_mfg_id:04X}, ID_TYPE=1(Random Value), Rand[31:0]=0x{pid48 & 0xFFFFFFFF:08X}"

    # MIPI I3C BCR breakdown
    bcr_role = bits(bcr, 7, 6)
    bcr_hdr = bits(bcr, 5, 5)
    bcr_bridge = bits(bcr, 4, 4)
    bcr_offline = bits(bcr, 3, 3)
    bcr_ibi_pld = bits(bcr, 2, 2)
    bcr_ibi_cap = bits(bcr, 1, 1)
    bcr_spd_lim = bits(bcr, 0, 0)
    bcr_detail = (
        f"Role={BCR_ROLE_MAP[bcr_role]}, HDR={'支持' if bcr_hdr else '不支持'}, "
        f"Bridge={bcr_bridge}, Offline={bcr_offline}, "
        f"IBI_Payload={bcr_ibi_pld}, IBI_Cap={bcr_ibi_cap}, MaxSpeedLimit={bcr_spd_lim}"
    )

    dct_fields = [
        {"bits": "DW0[31:0]", "field": "PID[47:16]", "raw": fmt_hex32(pid_hi), "meaning": "48-bit Provisioned ID 高 32 位"},
        {"bits": "DW1[15:0]", "field": "PID[15:0]", "raw": f"0x{pid_lo:04X}", "meaning": "48-bit Provisioned ID 低 16 位"},
        {"bits": "{DW0, DW1[15:0]}", "field": "PID (48-bit)", "raw": fmt_hex48(pid48), "meaning": pid_detail},
        {"bits": "DW1[31:16]", "field": "RESERVED", "raw": f"0x{rsvd_dw1:04X}", "meaning": "保留位 (应为 0)" if rsvd_dw1 == 0 else "保留位 (非零告警)"},
        {"bits": "DW2[7:0]", "field": "DCR", "raw": f"0x{dcr:02X}", "meaning": "Device Characteristics Register (0x00=Generic 通用设备)" if dcr == 0 else f"Device Characteristics Register (设备类别码 0x{dcr:02X})"},
        {"bits": "DW2[15:8]", "field": "BCR", "raw": f"0x{bcr:02X}", "meaning": bcr_detail},
        {"bits": "DW2[31:16]", "field": "RESERVED", "raw": f"0x{rsvd_dw2:04X}", "meaning": "保留位 (应为 0)" if rsvd_dw2 == 0 else "保留位 (非零告警)"},
        {"bits": "DW3[7:0]", "field": "DYNAMIC_ADDRESS", "raw": f"0x{da_raw:02X}", "meaning": f"ENTDAA 分配的动态地址 (含 Bit7 奇校验): {da_desc}"},
        {"bits": "DW3[31:8]", "field": "RESERVED", "raw": f"0x{rsvd_dw3:06X}", "meaning": "保留位 (应为 0)" if rsvd_dw3 == 0 else "保留位 (非零告警)"},
    ]

    summary = (
        f"[DCT 表项] PID={fmt_hex48(pid48)} (MfgID=0x{mipi_mfg_id:04X})，BCR=0x{bcr:02X} ({BCR_ROLE_MAP[bcr_role]}，"
        f"{'支持HDR' if bcr_hdr else '仅SDR'}，{'支持IBI' if bcr_ibi_cap else '无IBI'}"
        f"{'+负载' if (bcr_ibi_cap and bcr_ibi_pld) else ''})，DCR=0x{dcr:02X}，已分配 DA={da_desc}。"
    )

    return {
        "type": "dct",
        "title": "MIPI I3C HCI v1.0 Device Characteristic Table (DCT) Entry (16-Byte)",
        "spec_ref": "Section 8.2 (Table 79)",
        "size_bytes": 16,
        "dwords": [fmt_hex32(w) for w in dwords],
        "dw_tags": [
            "DCT DW0 (PID[47:16])",
            "DCT DW1 (PID[15:0])",
            "DCT DW2 (BCR[15:8], DCR[7:0])",
            "DCT DW3 (DYNAMIC_ADDRESS[7:0])",
        ],
        "bytes_le": " ".join(f"{b:02X}" for w in dwords for b in w.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": None,
        "sections": [{"title": "1. DCT Entry Fields (DW0..DW3, 16 Bytes)", "fields": dct_fields}],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Section 8.5: Response Descriptor (4 Bytes, Table 91)
# ---------------------------------------------------------------------------

def decode_response_descriptor(dwords: List[int]) -> Dict[str, Any]:
    dw0 = dwords[0]
    warnings: List[str] = []

    data_len = bits(dw0, 15, 0)
    rsvd = bits(dw0, 23, 16)
    tid = bits(dw0, 27, 24)
    err_sts = bits(dw0, 31, 28)

    err_code, err_desc = RESP_ERR_STATUS_MAP[err_sts]
    if rsvd:
        warnings.append(f"DW0[23:16] RESERVED 位非零 (0x{rsvd:02X})。")
    if tid >= 0x8:
        warnings.append(f"TID = 0x{tid:X}；MIPI I3C HCI v1.0 Table 91 标注 0x0..0x7 为合法范围 (0x8..0xF 保留)。")
    if err_code == "RESERVED":
        warnings.append(f"ERR_STATUS = 0x{err_sts:X} 为规范保留错误码。")

    fields = [
        {"bits": "DW0[15:0]", "field": "DATA_LENGTH", "raw": f"{data_len} (0x{data_len:04X})", "meaning": f"数值 {data_len}：写传输=剩余未写字节数；读传输=实际接收字节数；ENTDAA/SETDASA=剩余未分配设备数"},
        {"bits": "DW0[23:16]", "field": "RESERVED", "raw": f"0x{rsvd:02X}", "meaning": "保留位 (应为 0)" if rsvd == 0 else "保留位 (非零告警)"},
        {"bits": "DW0[27:24]", "field": "TID", "raw": f"0x{tid:X} ({tid})", "meaning": "对应命令的 Transaction ID"},
        {"bits": "DW0[31:28]", "field": "ERR_STATUS", "raw": f"0x{err_sts:X}", "meaning": f"{err_code} - {err_desc}"},
    ]

    summary = (
        f"[Response 描述符] TID={tid} (0x{tid:X})，状态 {err_code} (0x{err_sts:X}: {err_desc})，"
        f"DATA_LENGTH={data_len} (读=已收 {data_len}B / 写=剩余 {data_len}B / 地址分配=剩余 {data_len} 台)。"
    )

    return {
        "type": "resp",
        "title": "MIPI I3C HCI v1.0 Response Descriptor (4-Byte)",
        "spec_ref": "Section 8.5 (Table 91)",
        "size_bytes": 4,
        "dwords": [fmt_hex32(dw0)],
        "dw_tags": ["Response Descriptor"],
        "bytes_le": " ".join(f"{b:02X}" for b in dw0.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": None,
        "sections": [{"title": "1. Response Descriptor Fields (DW0, 4 Bytes)", "fields": fields}],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Section 8.6: IBI Status Descriptor (4 Bytes, Table 92)
# ---------------------------------------------------------------------------

def decode_ibi_status_descriptor(dwords: List[int]) -> Dict[str, Any]:
    dw0 = dwords[0]
    warnings: List[str] = []

    data_len = bits(dw0, 7, 0)
    ibi_id = bits(dw0, 15, 8)
    chunks = bits(dw0, 23, 16)
    last_sts = bits(dw0, 24, 24)
    ts = bits(dw0, 25, 25)
    hw_ctx = bits(dw0, 28, 26)
    rsvd = bits(dw0, 30, 29)
    ibi_sts = bits(dw0, 31, 31)

    if rsvd:
        warnings.append(f"DW0[30:29] RESERVED 位非零 (0x{rsvd:X})。")

    if ibi_id == 0x04:
        ibi_kind = "Hot-Join (7'h02/W)"
        ibi_id_desc = "0x04 -> Hot-Join 请求 (固定地址 7'h02, RnW=0)"
    else:
        addr7 = bits(ibi_id, 7, 1)
        rnw = bits(ibi_id, 0, 0)
        if rnw:
            ibi_kind = f"Target IBI / SIR (来自 DA=7'h{addr7:02X})"
            ibi_id_desc = f"DA=7'h{addr7:02X}, RnW=1 -> Target Interrupt Request (SIR / 普通 IBI)"
        else:
            ibi_kind = f"Controller Role / MR (来自 DA=7'h{addr7:02X})"
            ibi_id_desc = f"DA=7'h{addr7:02X}, RnW=0 -> Secondary Controller / Master Request (MR)"

    fields = [
        {"bits": "DW0[7:0]", "field": "DATA_LENGTH", "raw": f"{data_len} (0x{data_len:02X})", "meaning": f"{data_len} Bytes (PIO=本次切片/总数据字节数；DMA=最后一个 Chunk 中的有效字节数)"},
        {"bits": "DW0[15:8]", "field": "IBI_ID", "raw": f"0x{ibi_id:02X}", "meaning": ibi_id_desc},
        {"bits": "DW0[23:16]", "field": "CHUNKS", "raw": f"{chunks} (0x{chunks:02X})", "meaning": f"DMA IBI Data Ring 占用 Chunk 数量: {chunks} (PIO 模式下为 0)"},
        {"bits": "DW0[24]", "field": "LAST_STATUS", "raw": str(last_sts), "meaning": "1: 本次 IBI 事务的最后一个状态片段" if last_sts else "0: 非末片（后续仍有分段 IBI 状态与数据）"},
        {"bits": "DW0[25]", "field": "TS", "raw": str(ts), "meaning": "ON (1: 数据流头部包含主控时间戳)" if ts else "OFF (0: 无主控时间戳)"},
        {"bits": "DW0[28:26]", "field": "HW_CONTEXT", "raw": f"0x{hw_ctx:X} ({hw_ctx})", "meaning": "硬件内部上下文标识 (对软件透明)"},
        {"bits": "DW0[30:29]", "field": "RESERVED", "raw": f"0x{rsvd:X}", "meaning": "保留位 (应为 0)" if rsvd == 0 else "保留位 (非零告警)"},
        {"bits": "DW0[31]", "field": "IBI_STS", "raw": str(ibi_sts), "meaning": "NACK (1: 控制器 NACK 拒绝该 IBI 并自动发送 DISEC)" if ibi_sts else "ACK (0: 控制器 ACK 接受该 IBI)"},
    ]

    summary = (
        f"[IBI Status 描述符] {ibi_kind}，处理结果={'NACK 拒绝并自动 DISEC' if ibi_sts else 'ACK 接受'}，"
        f"{'带时间戳' if ts else '无时间戳'}，{'末片(LAST=1)' if last_sts else '分段中(LAST=0)'}，"
        f"CHUNKS={chunks}，DATA_LENGTH={data_len} Bytes。"
    )

    return {
        "type": "ibi",
        "title": "MIPI I3C HCI v1.0 IBI Status Descriptor (4-Byte)",
        "spec_ref": "Section 8.6 (Table 92)",
        "size_bytes": 4,
        "dwords": [fmt_hex32(dw0)],
        "dw_tags": ["IBI Status Descriptor"],
        "bytes_le": " ".join(f"{b:02X}" for b in dw0.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": None,
        "sections": [{"title": "1. IBI Status Descriptor Fields (DW0, 4 Bytes)", "fields": fields}],
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Section 8.3.1: Standalone Data Buffer / SG Descriptor (12 Bytes, Table 80)
# ---------------------------------------------------------------------------

def decode_data_buffer_descriptor(dwords: List[int], is_sg_entry: bool = False) -> Dict[str, Any]:
    dw0, dw1, dw2 = dwords
    fields, warns, meta = _build_data_buffer_fields(dw0, dw1, dw2, base_dw_idx=0)
    if is_sg_entry:
        if meta["blp"]:
            warns.append("Scatter-Gather 链表表项内 BLP 位无效（Table 80 规定 BLP 仅在 Transfer Descriptor 中有效，链表内禁止嵌套 BLP=1）。")
        if meta["ioc"]:
            warns.append("Scatter-Gather 链表表项内 IOC 位应为 0（Table 80 规定软件不得在 SG 链表表项中置位 IOC）。")
        summary = (
            f"[Scatter-Gather 链表表项 (Data Buffer Descriptor)] 指向物理内存段 @ {fmt_hex64(meta['buf_ptr'])}，"
            f"段大小 {meta['block_size']} Bytes。"
        )
        title = "MIPI I3C HCI v1.0 Scatter-Gather Data Buffer Descriptor Entry (12-Byte)"
    elif meta["blp"]:
        summary = (
            f"[Data Buffer 描述符 / SG List] 指向 Scatter-Gather 链表 @ {fmt_hex64(meta['buf_ptr'])}，"
            f"共 {meta['block_size']} 项，IOC={meta['ioc']}。"
        )
        title = "MIPI I3C HCI v1.0 Data Buffer Descriptor (12-Byte)"
    else:
        summary = (
            f"[Data Buffer 描述符 / 单块缓冲] 物理基址 {fmt_hex64(meta['buf_ptr'])}，"
            f"大小 {meta['block_size']} Bytes，IOC={meta['ioc']}。"
        )
        title = "MIPI I3C HCI v1.0 Data Buffer Descriptor (12-Byte)"
    return {
        "type": "sg" if is_sg_entry else "buf",
        "title": title,
        "spec_ref": "Section 8.3.1 (Table 80)",
        "size_bytes": 12,
        "dwords": [fmt_hex32(w) for w in dwords],
        "dw_tags": [
            "Data Buffer Flags / Size",
            "Data Buffer Pointer Lo",
            "Data Buffer Pointer Hi",
        ],
        "bytes_le": " ".join(f"{b:02X}" for w in dwords for b in w.to_bytes(4, "little")),
        "summary": summary,
        "bus_sequence": None,
        "sections": [{"title": "1. Data Buffer Descriptor (DW0..DW2, 12 Bytes)", "fields": fields}],
        "warnings": warns,
    }


# ---------------------------------------------------------------------------
# Output Renderers (Plain Text / Markdown / JSON)
# ---------------------------------------------------------------------------

def _md_escape(text: str) -> str:
    return text.replace("|", "\\|")


def render_markdown(result: Dict[str, Any], parse_note: str) -> str:
    lines: List[str] = []
    lines.append(f"## {result['title']} 解析")
    lines.append("")
    lines.append(f"- **规范章节**：MIPI I3C HCI v1.0 {result['spec_ref']}")
    lines.append(f"- **解析方式**：{parse_note}")
    lines.append(f"- **含义总结**：{result['summary']}")
    if result.get("bus_sequence"):
        lines.append(f"- **预期 I3C 总线事务**：`{result['bus_sequence']}`")
    lines.append("")

    dw_cnt = len(result["dwords"])
    lines.append(f"### 原始数据（{result['size_bytes']} Bytes / {dw_cnt} DWORD{'s' if dw_cnt > 1 else ''}）")
    lines.append("")
    lines.append("| Offset | DWORD | 数值 | 说明 |")
    lines.append("| :--- | :--- | :--- | :--- |")
    for idx, dw_str in enumerate(result["dwords"]):
        lines.append(f"| `+0x{idx * 4:02X}` | `DW{idx}` | `{dw_str}` | {result['dw_tags'][idx]} |")
    lines.append("")
    lines.append(f"- **{result['size_bytes']}B 小端字节流**：`{result['bytes_le']}`")

    for sec in result["sections"]:
        lines.append("")
        lines.append(f"### {sec['title']}")
        lines.append("")
        lines.append("| 位域 | 字段名 | 数值 | 含义 |")
        lines.append("| :--- | :--- | :--- | :--- |")
        for f in sec["fields"]:
            lines.append(
                f"| `{f['bits']}` | `{f['field']}` | `{f['raw']}` | {_md_escape(f['meaning'])} |"
            )

    if result["warnings"]:
        lines.append("")
        lines.append(f"### {len(result['sections']) + 1}. 规范检查与告警")
        lines.append("")
        for w in result["warnings"]:
            lines.append(f"> - ⚠️ {w}")

    return "\n".join(lines)


def render_report(result: Dict[str, Any], parse_note: str) -> str:
    lines: List[str] = []
    sep = "=" * 88
    sub = "-" * 88

    lines.append(sep)
    lines.append(f"{result['title']} 解析结果  [{result['spec_ref']}]")
    lines.append(sep)
    lines.append(f"[解析方式] {parse_note}")
    lines.append("[原始数据]")
    for idx, dw_str in enumerate(result["dwords"]):
        lines.append(f"  DW{idx} (+0x{idx * 4:02X}) = {dw_str}   # {result['dw_tags'][idx]}")
    lines.append(f"  {result['size_bytes']}B (LE)    = {result['bytes_le']}")
    lines.append("")

    lines.append("[含义总结]")
    lines.append(f"  {result['summary']}")
    if result.get("bus_sequence"):
        lines.append("")
        lines.append("[预期 I3C 总线事务]")
        lines.append(f"  {result['bus_sequence']}")

    for sec in result["sections"]:
        lines.append("")
        lines.append(sub)
        lines.append(sec["title"])
        lines.append(sub)
        raw_w = max(18, max((len(f["raw"]) for f in sec["fields"]), default=18) + 2)
        bits_w = max(14, max((len(f["bits"]) for f in sec["fields"]), default=14) + 2)
        lines.append(f"  {'位域':<{bits_w}} {'字段名':<22} {'数值':<{raw_w}} {'含义'}")
        lines.append(f"  {'-' * bits_w} {'-' * 22} {'-' * raw_w} {'-' * 26}")
        for f in sec["fields"]:
            lines.append(f"  {f['bits']:<{bits_w}} {f['field']:<22} {f['raw']:<{raw_w}} {f['meaning']}")

    if result["warnings"]:
        lines.append("")
        lines.append(sub)
        lines.append(f"{len(result['sections']) + 1}. 规范检查与告警 (Warnings)")
        lines.append(sub)
        for i, w in enumerate(result["warnings"], 1):
            lines.append(f"  [!] ({i}) {w}")

    lines.append(sep)
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI & Interactive REPL
# ---------------------------------------------------------------------------

class _ParserExit(Exception):
    def __init__(self, status: int = 0, message: Optional[str] = None) -> None:
        super().__init__(message or "")
        self.status = status
        self.message = message


class _NoExitArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        raise ValueError(message)

    def exit(self, status: int = 0, message: Optional[str] = None) -> None:
        if message:
            print(message, end="")
        raise _ParserExit(status, message)


def _add_common_options(parser: argparse.ArgumentParser, for_repl: bool = False) -> None:
    parser.add_argument(
        "items",
        nargs="*",
        help="格式: <类型> <十六进制数据>，类型必须为 cmd / dat / dct / resp / ibi / buf 之一",
    )
    parser.add_argument(
        "--order",
        choices=["auto", "low-first", "high-first", "dw0-first", "dw4-first", "bytes-le", "bytes-be"],
        default=None if for_repl else "auto",
        help="字序/段序解析方式，默认 auto（空格多段默认左低右高；单串默认高在左/低在右；字节序列默认小端）",
    )
    parser.add_argument(
        "--raw-concat",
        dest="raw_concat",
        action="store_true",
        default=None if for_repl else False,
        help="禁用 4 位下划线分组自动补前导 0，直接去除空格和下划线拼接后截取低位",
    )
    parser.add_argument(
        "--no-raw-concat",
        dest="raw_concat",
        action="store_false",
        help="重新启用 4 位下划线分组自动补前导 0（默认开启）",
    )
    parser.add_argument(
        "--i2c",
        dest="i2c",
        action="store_true",
        default=None if for_repl else False,
        help="解析 cmd 时按 Legacy I2C 设备模式解释 MODE 与总线事务（对应 DAT.DEVICE = 1）",
    )
    parser.add_argument(
        "--no-i2c",
        dest="i2c",
        action="store_false",
        help="切回 I3C 设备模式解析（默认）",
    )
    parser.add_argument(
        "--format",
        choices=["md", "plain", "json"],
        default=None if for_repl else "plain",
        help="输出格式：plain (纯文本表格，默认)、md (Markdown，便于拷贝到笔记)、json",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        default=False,
        help="以 JSON 格式输出解析结果（等同于 --format json）",
    )
    parser.add_argument(
        "-o",
        "--output",
        default=None,
        help="可选：将解析结果保存到指定文件（例如 notes.md；交互模式下会追加写入）",
    )
    parser.add_argument(
        "--no-output",
        action="store_true",
        default=False,
        help="取消导出到文件，仅在终端输出",
    )


def _split_repl_tokens(line: str) -> List[str]:
    if '"' not in line:
        return line.split()
    sentinel = "__VLOG_TICK__"
    protected = re.sub(r"(\d+)'([hH])", rf"\1{sentinel}\2", line)
    try:
        tokens = shlex.split(protected)
    except ValueError:
        tokens = line.split()
    return [t.replace(sentinel, "'") for t in tokens]


def _fmt_config(cfg: Dict[str, Any]) -> str:
    out_str = cfg["output"] if cfg["output"] else "(仅终端)"
    return (
        f"format={cfg['format']}, order={cfg['order']}, "
        f"i2c={'on' if cfg['i2c'] else 'off'}, "
        f"raw_concat={'on' if cfg['raw_concat'] else 'off'}, "
        f"output={out_str}"
    )


USAGE_GUIDE = """\
========================================================================================
MIPI I3C HCI v1.0 Section 8 数据结构解析器 — 命令说明
========================================================================================

【1. 基本语法（必须指定描述符类型，每次解析一种）】
  命令行模式:
    python3 i3c_hci_desc_decoder.py [选项] <类型> <十六进制数据>
    python3 i3c_hci_desc_decoder.py [初始选项]            # 不带数据进入交互模式
    python3 i3c_hci_desc_decoder.py help                  # 显示本命令说明

  交互模式 (i3c-hci>):
    <类型> <十六进制数据>                                  # 按当前会话配置解析
    <选项>                                                # 持久修改当前会话配置
    <选项> <类型> <十六进制数据>                           # 单次覆盖配置（不改会话默认）

【2. 支持的描述符类型（MIPI I3C HCI v1.0 Section 8，不区分大小写）】
  cmd  (别名: xfer, command)     20 Bytes (5 DW)  Transfer / Command Descriptor (Sec 8.3/8.4)
  dat                            8 Bytes  (2 DW)  Device Address Table 表项 (Sec 8.1, Table 78)
  dct                            16 Bytes (4 DW)  Device Characteristic Table 表项 (Sec 8.2, Table 79)
  resp (别名: response)          4 Bytes  (1 DW)  Response Descriptor (Sec 8.5, Table 91)
  ibi  (别名: ibists, ibi_status) 4 Bytes (1 DW)  IBI Status Descriptor (Sec 8.6, Table 92)
  buf  (别名: dbd, buffer)       12 Bytes (3 DW)  Data Buffer Descriptor (Sec 8.3.1, Table 80)
  sg                             12 Bytes (3 DW)  Scatter-Gather 链表表项 (额外校验 BLP/IOC=0)

【3. 输入格式与超长截断规则】
  - 格式 1 (空格分隔多段，如 128-bit 总线两拍):
      默认左低右高（左段为低位、右段为高位，段内高位在左、低位在右），按 {高段, 低段} 拼接后
      自动截取低有效 N 字节（N 取决于所选类型）。
  - 格式 2 (下划线/连续单串，含 Verilog N'h...):
      默认整体高位在左、低位在右；超过 N 字节自动截取右侧低有效 N 字节，不足 N 字节高位补 0。
  - 精确 DWORD 序列 (如 5 DW 给 cmd、2 DW 给 dat、4 DW 给 dct): 默认内存顺序 DW0..DW(k-1)。
  - 字节序列 (如 92 03 03 c4 ...): 默认小端拼装 DWORD，超长取低地址前 N 字节。
  - 4 位下划线分组若省略前导 0（如 ..._d000_101_5188_...），默认自动补齐防错位；
    加 --raw-concat 可关闭自动补齐、按原始字符直接拼接截断。

【4. 可用选项（命令行与交互模式通用）】
  --format {plain|md|json}       输出格式：plain=纯文本表格(默认), md=Markdown(便于记笔记), json
  --json                         等同于 --format json
  --order  {auto|low-first|high-first|dw0-first|dw4-first|bytes-le|bytes-be}
                                 字序/段序控制（默认 auto；high-first 可切为空格多段左高右低）
  --i2c / --no-i2c               按 Legacy I2C / I3C 模式解析 cmd 的 MODE 与总线事务
  --raw-concat / --no-raw-concat 禁用 / 启用 4 位下划线分组自动补前导 0
  -o <file> / --no-output        导出结果到文件（多条自动 --- 分隔追加）/ 关闭导出

【5. 交互模式内置指令】
  help / ?                       显示本命令说明
  clear / clr / cls              输出多行空白隔离上次输出（保留历史可上翻）
  status / config / show         查看当前会话生效的配置
  reset                          恢复全部配置为默认值 (format=plain, order=auto, i2c=off)
  q / quit / exit                退出交互模式

【6. 常用示例】
  # 命令行解析各类描述符
  python3 i3c_hci_desc_decoder.py cmd 101_5188_4000_0000_0000_0007_c883_c061
  python3 i3c_hci_desc_decoder.py cmd 101_5188_4000_0000_0000_0007_c883_c061 101_5188_4000_0000_0000_0007_8000_d000
  python3 i3c_hci_desc_decoder.py --format md dat 0x2008_9030 0x0406_A5FF
  python3 i3c_hci_desc_decoder.py dct 0x0104_1234 0x0000_5566 0x0000_2622 0x0000_0008
  python3 i3c_hci_desc_decoder.py resp 0x5200_0004
  python3 i3c_hci_desc_decoder.py ibi 0x0301_1104
  python3 i3c_hci_desc_decoder.py sg 0x0000_0010 0x1000_3000 0x0000_0000

  # 交互模式动态切参数
  i3c-hci> --format md
  i3c-hci> --order high-first
  i3c-hci> --format plain --order auto cmd 101_5188_4000_0000_0000_0007_c883_c061
  i3c-hci> status
  i3c-hci> reset
========================================================================================
"""


def _clear_screen() -> None:
    rows = shutil.get_terminal_size(fallback=(80, 40)).lines
    print("\n" * max(rows, 30), end="", flush=True)


def _print_repl_help() -> None:
    print(USAGE_GUIDE, end="")


def decode_typed_items(items: List[str], cfg: Dict[str, Any]) -> Tuple[Dict[str, Any], str]:
    if not items:
        raise ValueError("缺少描述符类型与数据。格式: <cmd|dat|dct|resp|ibi|buf> <十六进制数据>")

    type_token = items[0].lower()
    if type_token not in TYPE_ALIAS_MAP:
        raise ValueError(
            f"必须先指定描述符类型（cmd / dat / dct / resp / ibi / buf），"
            f"未识别的类型前缀: '{items[0]}'。示例: cmd {items[0]}"
        )

    canon_type = TYPE_ALIAS_MAP[type_token]
    data_tokens = items[1:]
    if not data_tokens:
        spec = DESC_TYPE_SPECS[canon_type]
        raise ValueError(f"已指定类型 '{canon_type}' ({spec['label']})，但缺少十六进制数据。")

    raw_data = " ".join(data_tokens)
    target_bytes = DESC_TYPE_SPECS[canon_type]["size_bytes"]
    dwords, byte_cnt, note = parse_descriptor_input(
        raw_data,
        target_bytes=target_bytes,
        order=cfg["order"],
        raw_concat=cfg["raw_concat"],
        allow_partial_cmd=(canon_type == "cmd"),
    )

    if canon_type == "cmd":
        result = decode_transfer_descriptor(dwords, byte_cnt, i2c_mode=cfg["i2c"])
    elif canon_type == "dat":
        result = decode_dat_entry(dwords)
    elif canon_type == "dct":
        result = decode_dct_entry(dwords)
    elif canon_type == "resp":
        result = decode_response_descriptor(dwords)
    elif canon_type == "ibi":
        result = decode_ibi_status_descriptor(dwords)
    else:
        result = decode_data_buffer_descriptor(dwords, is_sg_entry=(type_token == "sg"))

    return result, note


def main() -> int:
    parser = argparse.ArgumentParser(
        description="解析 MIPI I3C HCI v1.0 Section 8 全部数据结构 (cmd / dat / dct / resp / ibi / buf / sg)。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=USAGE_GUIDE,
    )
    _add_common_options(parser, for_repl=False)
    args = parser.parse_args()

    repl_parser = _NoExitArgumentParser(prog="i3c-hci>", add_help=False)
    _add_common_options(repl_parser, for_repl=True)
    repl_parser.add_argument("-h", "--help", dest="show_help", action="store_true", default=False)

    default_cfg: Dict[str, Any] = {
        "format": "plain",
        "order": "auto",
        "i2c": False,
        "raw_concat": False,
        "output": None,
    }
    session_cfg: Dict[str, Any] = {
        "format": "json" if args.json else args.format,
        "order": args.order,
        "i2c": bool(args.i2c),
        "raw_concat": bool(args.raw_concat),
        "output": None if args.no_output else args.output,
    }
    written_files = set()

    def run_decode(items: List[str], cfg: Dict[str, Any]) -> int:
        try:
            result, note = decode_typed_items(items, cfg)
            if cfg["format"] == "json":
                rendered = json.dumps({"parse_note": note, **result}, ensure_ascii=False, indent=2)
            elif cfg["format"] == "md":
                rendered = render_markdown(result, note)
            else:
                rendered = render_report(result, note)

            print(rendered)
            out_path = cfg["output"]
            if out_path:
                append_mode = out_path in written_files
                with open(out_path, "a" if append_mode else "w", encoding="utf-8") as fp:
                    if append_mode:
                        fp.write("\n\n---\n\n")
                    fp.write(rendered + "\n")
                written_files.add(out_path)
            return 0
        except ValueError as exc:
            print(f"[ERROR] {exc}", file=sys.stderr)
            return 1

    def handle_interactive_line(line: str, interactive: bool) -> int:
        low = line.lower()
        if low in ("help", "?"):
            _print_repl_help()
            return 0
        if low in ("clear", "clr", "cls"):
            _clear_screen()
            return 0
        if low in ("status", "show", "config"):
            print(f"[CONFIG] {_fmt_config(session_cfg)}")
            return 0
        if low == "reset":
            session_cfg.update(default_cfg)
            print(f"[OK] 已恢复默认配置: {_fmt_config(session_cfg)}")
            return 0

        tokens = _split_repl_tokens(line)
        has_flag = any(t.startswith("-") for t in tokens)
        if not has_flag:
            return run_decode(tokens, session_cfg)

        try:
            parsed = repl_parser.parse_args(tokens)
        except _ParserExit:
            return 0
        except ValueError as exc:
            print(f"[ERROR] 命令参数错误: {exc}（输入 help 查看可用选项）", file=sys.stderr)
            return 1

        if parsed.show_help:
            _print_repl_help()
            return 0

        updates: Dict[str, Any] = {}
        if parsed.format is not None:
            updates["format"] = parsed.format
        if parsed.json:
            updates["format"] = "json"
        if parsed.order is not None:
            updates["order"] = parsed.order
        if parsed.i2c is not None:
            updates["i2c"] = parsed.i2c
        if parsed.raw_concat is not None:
            updates["raw_concat"] = parsed.raw_concat
        if parsed.no_output:
            updates["output"] = None
        elif parsed.output is not None:
            updates["output"] = parsed.output if parsed.output != "" else None

        if not parsed.items:
            session_cfg.update(updates)
            if interactive:
                print(f"[OK] 已更新配置: {_fmt_config(session_cfg)}")
            return 0

        eff_cfg = {**session_cfg, **updates}
        return run_decode(parsed.items, eff_cfg)

    if args.items:
        if len(args.items) == 1 and args.items[0].lower() in ("help", "?"):
            _print_repl_help()
            return 0
        return run_decode(args.items, session_cfg)

    if not sys.stdin.isatty():
        rc = 0
        for line in sys.stdin:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.lower() in ("q", "quit", "exit"):
                break
            rc |= handle_interactive_line(line, interactive=False)
        return rc

    print("MIPI I3C HCI v1.0 Section 8 数据结构解析器 (交互模式)")
    print(f"当前配置: {_fmt_config(session_cfg)}")
    print("请输入 <cmd|dat|dct|resp|ibi|buf> <数据>，或 --format / --order 等切换配置（help 帮助，q 退出）：")
    while True:
        try:
            line = input("\ni3c-hci> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not line:
            continue
        if line.lower() in ("q", "quit", "exit"):
            break
        handle_interactive_line(line, interactive=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
