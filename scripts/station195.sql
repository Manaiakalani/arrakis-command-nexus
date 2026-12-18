-- Run with psql on the game database after a backup. Never replace a partition.
BEGIN;
DO $$
DECLARE
    station CONSTANT text := 'CB_Ecolab_Bronze_Green_195';
BEGIN
    LOCK TABLE dune.world_partition IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    IF EXISTS (SELECT FROM dune.world_partition
               WHERE (partition_id = 22 OR (map = station AND dimension_index = 0))
                 AND (partition_id <> 22 OR map IS DISTINCT FROM station
                      OR dimension_index IS DISTINCT FROM 0 OR blocked)) THEN
        RAISE EXCEPTION 'Conflicting or disabled Station 195 partition, check world template';
    END IF;
    IF NOT EXISTS (SELECT FROM dune.world_partition WHERE partition_id = 22) THEN
        INSERT INTO dune.world_partition (partition_id, map, partition_definition, dimension_index)
        VALUES (22, station, '{"box":{"min_x":0,"max_x":1,"min_y":0,"max_y":1},"type":"box2d_array"}', 0);
    END IF;
END $$;
COMMIT;
