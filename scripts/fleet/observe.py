"""Linux only. Sample host UDP and core IGW counters without logging player data."""
import argparse
import datetime
import json
import re
import subprocess
import time
from pathlib import Path
from settings import CATALOG, CORE
PORTS = {r['port'] + 111: r['service'] for r in CATALOG if r['id'] in CORE}
EVENTS = {'overflow': 'NumOutRec 2047 exceeds', 'index_lost': 'has no server index', 'partition_invalid': 'Quadtree entry for local server is invalid', 'fatal': 'Signal 11 caught.'}

def counters():
    lines = [x.split()[1:] for x in Path('/proc/net/snmp').read_text().splitlines() if x.startswith('Udp:')]
    udp = dict(zip(lines[0], map(int, lines[1])))
    data = {'host_rcvbuf_errors': udp['RcvbufErrors'], 'ports': {}}
    for line in Path('/proc/net/udp').read_text().splitlines()[1:]:
        fields = line.split()
        port = int(fields[1].split(':')[1], 16)
        if port in PORTS:
            data['ports'][PORTS[port]] = dict(inode=fields[9], drops=int(fields[-1]))
    return data
