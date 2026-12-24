import manager as m
maps = m.config()
assert len(maps) == 41 - len(m.CORE) and (not set(maps) & m.CORE)
assert m.eligible((True, 0, False, 0), 900, False)
assert not m.eligible((True, 0, False, 0), 899, False)
assert not m.eligible((True, 0, False, 1), 0, True)
for row in [(False, 0, False, 0), (True, 1, False, 1), (True, 0, True, 0)]:
    assert not m.eligible(row, 9999, True)
for (i, name) in maps.items():
    data = 'rabbitmq_detailed_queue_consumers{queue="' + name + '_travelAgency"} 1\n'
    data += 'rabbitmq_detailed_queue_messages{queue="' + name + str(i) + '_queue"} 99\n'
    data += 'rabbitmq_detailed_channel_messages_delivered_total{channel="c",queue="' + name + '_travelAgency"} 2\n'
    (counters, busy, visible) = m.metrics(data, maps)
    assert visible == {i} and (not busy)
    assert {k for k in counters if m.increased({}, counters[k])} == {i}
    assert not m.increased(counters[i], counters[i])
    assert m.metrics('rabbitmq_detailed_queue_messages{queue="' + name + '_travelAgency"} 1', maps)[1] == {i}
assert len(set(m.NAMES.values())) == 41 - len(m.CORE)
print(len(maps), ' isolated wake signals, idle and core exclusions passed')
