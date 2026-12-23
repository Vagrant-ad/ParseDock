package org.parsedock.task.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.parsedock.task.entity.ParseTaskEntity;

@Mapper
public interface ParseTaskMapper extends BaseMapper<ParseTaskEntity> {
}
